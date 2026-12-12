// The conversation loop: one typed question, answered by Claude in as many
// steps as it needs. Each step is one streaming request (ai/claude.ts),
// whose messages are the conversation so far (the signed transcript,
// ai/history.ts), then the question, then this turn's rounds of tools:
//
//   - The model may call tools. They're checked against their capability's
//     input and run at once through the registry (core/ask.ts runTools):
//     the visitor sees each tool line go running → done or error, and each
//     widget as soon as its result is in, before the model writes. The
//     results go back as one user message, and the next step starts.
//   - Its words stream in, and are shown a sentence at a time, each only
//     once it passes the number and date check (ai/shared.ts) against the
//     facts of every tool called so far, the earlier turns' tool results
//     (a follow-up may restate an earlier figure) and the date. The first
//     sentence that fails stops the stream: it and everything after it are
//     dropped.
//
// Each round of tools is recorded on the turn (core/ask.ts `record`) for
// the transcript. The visitor leaving (the turn's signal) stops the stream
// at once, so nobody pays for words nobody reads.
//
// Caps: at most MAX_ROUNDS rounds of tools (the step after the last one
// may not call any), DEADLINE_MS for the whole turn, and IDLE_MS between
// two events of a stream (the first token included). Past any of them, or
// on a refusal, a cut-off (max_tokens), an empty reply or an API error, the
// turn ends: with the sentences already shown if there are any; otherwise
// with the template sentences of the tools that ran (each capability's
// `toText`), or, with no tools run, the fixed shrug (or "couldn't answer"
// when the model failed). Nothing unchecked ever reaches the visitor.
//
// Logs: one `claude_usage` line per request (its step), and one
// `claude_reply` per turn. Never the question, the reply or visitor data:
// only counts, reasons and the figures a reply made up.

import type Anthropic from "@anthropic-ai/sdk";
import { REGISTRY } from "../capabilities";
import { help, NO_ANSWER, record, runTools, shrug, closing, suggestions, templateText, type Model, type Ran, type ToolCall, type Turn } from "../core/ask";
import type { AskEvent } from "../core/events";
import { cleanText } from "../core/sanitize";
import { request, type Log, type MessageStream, type StreamMessage } from "./claude";
import { historyMessages, historySources } from "./history";
import { sentences } from "./sentences";
import { fenced, MAX_REPLY, ungrounded } from "./shared";

/** Rounds of tool calls a turn may make. */
export const MAX_ROUNDS = 3;
/** The whole turn's budget for the model, tool time included. */
export const DEADLINE_MS = 20_000;
/** The longest a stream may go quiet, its first token included. Under the
 *  page's 12s stall timer (src/chat/client.ts STALL_MS). */
export const IDLE_MS = 8_000;

/** Why the model's words stopped short (or never showed). */
export type Reason = "refusal" | "max_tokens" | "empty" | "too_long" | "ungrounded" | "timeout" | "error" | "tool_cap" | "left";

/** Blocks a declined attempt leaves before a server-side fallback that
 *  mustn't be sent back (or run): the fallback model continues from the
 *  text alone. */
const BEFORE_FALLBACK = new Set(["thinking", "redacted_thinking", "tool_use", "server_tool_use"]);

/** A message's content as it goes back in the next request: as it came,
 *  less what a declined attempt left before the last `fallback` block. */
function echo(content: Anthropic.Beta.BetaContentBlock[]): Anthropic.Beta.BetaContentBlock[] {
	const at = content.findLastIndex((b) => (b.type as string) === "fallback");
	return at < 0 ? content : content.filter((b, i) => i > at || !BEFORE_FALLBACK.has(b.type));
}

export interface ConverseOptions {
	stream: StreamMessage;
	log?: Log;
	maxRounds?: number;
	deadlineMs?: number;
	idleMs?: number;
}

class Timeout extends Error {}

class Left extends Error {}

/** Settles with `p`, or rejects with a Timeout once `ms` pass, or with Left
 *  as soon as `signal` fires. */
function within<T>(p: Promise<T>, ms: number, signal?: AbortSignal): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	let gone = () => {};
	return Promise.race([
		p,
		new Promise<never>((_, reject) => {
			timer = setTimeout(() => reject(new Timeout()), Math.max(0, ms));
			gone = () => reject(new Left());
			if (signal?.aborted) gone();
			signal?.addEventListener("abort", gone);
		}),
	]).finally(() => {
		clearTimeout(timer);
		signal?.removeEventListener("abort", gone);
	});
}

const num = (v: unknown) => (typeof v === "number" ? v : null);

/** A request's model, stop reason and token counts, read off its events as
 *  they come, so a stream stopped early still logs what it cost. */
function meter() {
	let model: string | null = null;
	let stop: string | null = null;
	const usage: Record<string, number | null> = {
		input_tokens: null,
		cache_creation_input_tokens: null,
		cache_read_input_tokens: null,
		output_tokens: null,
	};
	const take = (u: object | null | undefined) => {
		for (const k of Object.keys(usage)) {
			const v = num((u as Record<string, unknown> | null | undefined)?.[k]);
			if (v !== null) usage[k] = v;
		}
	};
	return {
		see(e: Anthropic.Beta.BetaRawMessageStreamEvent) {
			if (e.type === "message_start") {
				model = typeof e.message?.model === "string" ? e.message.model : null;
				take(e.message?.usage);
			} else if (e.type === "message_delta") {
				stop = e.delta?.stop_reason ?? stop;
				take(e.usage);
			}
		},
		line: (step: number, aborted: boolean) => ({ event: "claude_usage", step, model, stop_reason: stop, aborted, ...usage }),
		usage,
	};
}

/** Answers with Claude, through `stream` (ai/claude.ts anthropicStream in
 *  the Worker, a fake in tests). */
export const claudeModel =
	(stream: StreamMessage, log: Log = console.log, opts: Omit<ConverseOptions, "stream" | "log"> = {}): Model =>
	(q, turn) =>
		converse(q, turn, { ...opts, stream, log });

export async function* converse(q: string, t: Turn, opts: ConverseOptions): AsyncGenerator<AskEvent> {
	const reg = t.registry ?? REGISTRY;
	const log = opts.log ?? console.log;
	const maxRounds = opts.maxRounds ?? MAX_ROUNDS;
	const idleMs = opts.idleMs ?? IDLE_MS;
	const deadline = Date.now() + (opts.deadlineMs ?? DEADLINE_MS);
	const base = request(t.today, reg);
	// The conversation so far (its last block marked for the cache), then
	// the question.
	const messages: Anthropic.Beta.BetaMessageParam[] = [...historyMessages(t.history), { role: "user", content: `Today is ${t.today}.\n\n${fenced(q)}` }];
	const earlier = historySources(t.history);

	const ran: Ran[] = [];
	// What the reply may state: every fact of every tool so far, their
	// template sentences, the earlier turns' tool results, and the date.
	const sources = () => [...ran.flatMap((r) => [...r.facts, r.text]), ...earlier, t.today];
	// The reply as shown: one paragraph, one id, a sentence per delta.
	let textId: string | undefined;
	let shown = "";
	let released = 0;
	let reason: Reason | undefined;
	let bad: string[] | undefined;
	let wantsHelp = false;
	let rounds = 0;
	let steps = 0;
	const totals = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };

	/** A sentence as it would show, or why it can't. */
	const check = (raw: string): { delta: string } | { reason: Reason; ungrounded?: string[] } => {
		const s = cleanText(raw).trim();
		if (!s) return { delta: "" };
		const miss = ungrounded(s, sources());
		if (miss.length) return { reason: "ungrounded", ungrounded: miss };
		const delta = shown ? ` ${s}` : s;
		if ((shown + delta).length > MAX_REPLY) return { reason: "too_long" };
		return { delta };
	};
	/** Shows a checked sentence. */
	const say = (delta: string): AskEvent => {
		textId ??= t.id("t");
		shown += delta;
		released++;
		return { type: "text", id: textId, delta };
	};

	let current: MessageStream | undefined;
	let finished = false;
	// The visitor left: stop the stream now, not at the next event.
	const leave = () => current?.abort();
	t.signal?.addEventListener("abort", leave);
	try {
		for (let step = 0; ; step++) {
			if (t.signal?.aborted) {
				reason = "left";
				break;
			}
			if (Date.now() >= deadline) {
				reason = "timeout";
				break;
			}
			const last = rounds >= maxRounds;
			steps++;
			const m = meter();
			let aborted = false;
			let final: Anthropic.Beta.BetaMessage | undefined;
			const buf = sentences();
			try {
				// The step after the last round of tools may only write.
				const s = (current = opts.stream({ ...base, messages, ...(last ? { tool_choice: { type: "none" as const } } : {}) }));
				const done = s.finalMessage();
				done.catch(() => {});
				const it = s[Symbol.asyncIterator]();
				let stopped = false;
				for (;;) {
					const r = await within(it.next(), Math.min(idleMs, deadline - Date.now()), t.signal);
					if (r.done) break;
					m.see(r.value);
					const e = r.value;
					if (e.type !== "content_block_delta" || e.delta.type !== "text_delta") continue;
					for (const sentence of buf.push(e.delta.text)) {
						const v = check(sentence);
						if ("reason" in v) {
							({ reason, ungrounded: bad } = v);
							stopped = true;
							break;
						}
						if (v.delta) yield say(v.delta);
					}
					if (stopped) break;
				}
				if (stopped) {
					aborted = true;
					s.abort();
					current = undefined;
					break;
				}
				final = await within(done, Math.min(idleMs, deadline - Date.now()), t.signal);
				current = undefined;
			} catch (e) {
				aborted = true;
				current?.abort();
				current = undefined;
				reason = e instanceof Timeout ? "timeout" : e instanceof Left || t.signal?.aborted ? "left" : "error";
				break;
			} finally {
				const line = m.line(step, aborted);
				for (const k of Object.keys(totals) as (keyof typeof totals)[]) totals[k] += m.usage[k] ?? 0;
				log(JSON.stringify(line));
			}

			if (!final) break;
			const stop = final.stop_reason;
			const content = echo(final.content);
			const uses = content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
			if (stop === "refusal" || stop === "max_tokens") {
				// A refusal that stands, or words (or a tool call) cut off: the
				// unfinished sentence is dropped, and no tool runs.
				reason = stop;
				break;
			}
			if (stop !== "tool_use" || !uses.length) {
				// The end of the reply: its last sentence.
				const v = check(buf.rest());
				if ("reason" in v) ({ reason, ungrounded: bad } = v);
				else if (v.delta) yield say(v.delta);
				if (!released) reason ??= "empty";
				break;
			}
			if (last) {
				reason = "tool_cap";
				break;
			}

			// A round of tools. Words before the calls that never finished a
			// sentence are dropped.
			rounds++;
			const calls: ToolCall[] = [];
			const answers = new Map<string, Anthropic.Beta.BetaToolResultBlockParam>();
			for (const u of uses) {
				const c = reg.call(u.name, u.input, t.today, u.id);
				if (c) calls.push(c);
				else if (u.name === "about") wantsHelp = true;
				else answers.set(u.id, { type: "tool_result", tool_use_id: u.id, is_error: true, content: `That call didn't fit ${u.name}'s input, so it didn't run.` });
			}
			// "who are you": the fixed answer, with nothing more from the model.
			if (wantsHelp && !calls.length) break;
			wantsHelp = false;
			const before = ran.length;
			yield* runTools(t, calls, ran);
			if (t.signal?.aborted) {
				reason = "left";
				break;
			}
			for (const r of ran.slice(before))
				answers.set(r.call.id!, { type: "tool_result", tool_use_id: r.call.id!, content: r.content, ...(r.ok ? {} : { is_error: true }) });
			const results = uses.map(
				(u) =>
					answers.get(u.id) ?? { type: "tool_result" as const, tool_use_id: u.id, is_error: true, content: "The help answer isn't shown alongside other tools." },
			);
			// The round as the transcript keeps it: every call the model made,
			// as parsed when it fit, with the result it read.
			record(
				t,
				uses.map((u) => calls.find((c) => c.id === u.id) ?? { name: u.name, input: {} }),
				results.map((r) => ({ content: typeof r.content === "string" ? r.content : "", error: r.is_error === true })),
			);
			// The whole assistant turn goes back as it came, and every result in
			// one user message.
			messages.push({ role: "assistant", content: content as Anthropic.Beta.BetaContentBlockParam[] }, { role: "user", content: results });
		}
		finished = true;
	} finally {
		// The visitor left mid-stream: stop paying for words nobody reads.
		current?.abort();
		t.signal?.removeEventListener("abort", leave);
		if (!finished) reason ??= "left";
		log(
			JSON.stringify({
				event: "claude_reply",
				used: released ? "model" : "template",
				...(reason ? { reason } : {}),
				...(bad ? { ungrounded: bad } : {}),
				sentences: released,
				steps,
				rounds,
				tools: ran.length,
				...totals,
			}),
		);
	}

	if (released) {
		// A reply with no tools behind it still links to what I know.
		if (!ran.length) yield suggestions(t);
		return yield { type: "done" };
	}
	if (wantsHelp) return yield* help(t);
	if (ran.length) {
		yield { type: "text", id: textId ?? t.id("t"), delta: templateText(ran) };
		return yield { type: "done" };
	}
	if (reason === "error" || reason === "timeout" || reason === "refusal" || reason === "max_tokens") return yield* closing(t, NO_ANSWER);
	return yield* shrug(t);
}
