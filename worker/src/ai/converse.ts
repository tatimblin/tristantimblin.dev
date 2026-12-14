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
//     once it passes the number and date check (ai/grounding.ts) against the
//     facts of every tool called so far, the earlier turns' tool results
//     (a follow-up may restate an earlier figure) and the date. The first
//     sentence that fails stops the stream: it and everything after it are
//     dropped. Before any tool has run, a step's words are held until it
//     ends and checked then: words written before the first tools, or
//     alongside `decline` or `about`, are never shown. A reply with no tool
//     behind it, or after a tool whose results are names (the profile,
//     posts: the capability's `names`), must also name nothing (a capitalised
//     name, a link) the sources don't (unknownNames); after a tool that
//     returns his own words (posts, writing, quote: `quotes`), or with no tool
//     behind it, whatever it puts in quotation marks must be in the sources
//     word for word (misquoted); and no sentence may speak of Tristan's
//     data as the visitor's (addressesVisitor).
//   - `decline` (alone in its round) ends the turn with the fixed shrug and
//     no more requests: the model chooses why, Tristan's copy says what. It
//     is recorded as a round, so a follow-up knows it declined.
//   - After words or the templates, the follow-ups to what ran (core/ask.ts
//     `followups`): derived from the calls, never from the model, each one a
//     suggestion or a template the fast path answers for free.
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
// only counts, reasons and the figures a reply made up. (The handler tags
// each line with the conversation id and turn.) Each request's cost goes
// to `onCost`, for the daily budget.

import type Anthropic from "@anthropic-ai/sdk";
import { REGISTRY } from "../capabilities";
import { followups, help, lateWidget, NO_ANSWER, record, runTools, shrug, closing, templateText, type Model, type Ran, type ToolCall, type Turn } from "../core/ask";
import { DECLINE_TOOL, DeclineInput } from "../core/capability";
import type { AskEvent } from "@whois/chat-protocol/events";
import { cleanText } from "@whois/chat-protocol/sanitize";
import { costMicros } from "../budget/pricing";
import { MODEL, request, type Log, type MessageStream, type ModelId, type StreamMessage } from "./claude";
import { historyMessages, historySources } from "./history";
import { sentences } from "./sentences";
import { addressesVisitor, fenced, MAX_REPLY, misquoted, ungrounded, unknownNames } from "./grounding";

/** What the model reads back for a decline, in the transcript. */
const DECLINED = "Declined: the visitor was shown the fixed answer listing what I know.";

/** Rounds of tool calls a turn may make; one more once it has run a tool
 *  that asks for it (`extraRound`: writing, quote), so a quote refused can
 *  be fixed and called again. The deadline still holds. */
export const MAX_ROUNDS = 3;
/** The fewest characters (about 500 tokens) of a round's results worth a
 *  cache breakpoint: writing's posts are thousands. Writing them to the
 *  cache costs a quarter more than reading them once uncached; each step
 *  after reads them at a twentieth. */
export const CACHE_RESULTS_MIN = 2000;
/** The whole turn's budget for the model, tool time included. */
export const DEADLINE_MS = 20_000;
/** The longest a stream may go quiet, its first token included. Under the
 *  page's 12s stall timer (src/chat/client.ts STALL_MS). */
export const IDLE_MS = 8_000;

/** Why the model's words stopped short (or never showed). */
export type Reason = "refusal" | "max_tokens" | "empty" | "too_long" | "ungrounded" | "voice" | "timeout" | "error" | "tool_cap" | "left";

/** The names every reply may use: whose copy this is (the system prompt
 *  says so). */
const ALWAYS_NAMED = ["Tristan Timblin"];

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
	/** The model to ask (ai/claude.ts chooseModel); MODEL by default. */
	model?: ModelId;
	maxRounds?: number;
	deadlineMs?: number;
	idleMs?: number;
	/** Called after every request with what it cost, in micro-dollars
	 *  (budget/pricing.ts), as the model that answered it is priced: the
	 *  daily budget's settle (budget/gate.ts). */
	onCost?: (micros: number) => void;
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
	const base = request(t.today, reg, opts.model ?? MODEL);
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
	let declined: string | undefined;
	let rounds = 0;
	let steps = 0;
	// This turn's tool results that carry a cache breakpoint (at most one).
	let marked: Anthropic.Beta.BetaToolResultBlockParam[] = [];
	const totals = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };

	// Sentences held back: before any tool has run this turn, a step's words
	// wait for its end, unchecked, so words written alongside a decline (or
	// about, or before the first tools) are never shown, and never fail the
	// turn. They're checked when they're released.
	let held: string[] = [];
	/** A sentence as it would show, or why it can't. Its numbers and dates
	 *  must come from the sources; after the profile or posts, or with no tool behind
	 *  it, its names too (the profile's facts are text, and a reply with no
	 *  tool has nothing but earlier results to stand on); and it speaks as
	 *  Tristan, never of his data as the visitor's. */
	const check = (raw: string): { sentence: string } | { reason: Reason; ungrounded?: string[] } => {
		const s = cleanText(raw).trim();
		if (!s) return { sentence: "" };
		const miss = ungrounded(s, sources());
		if (!ran.length || ran.some((r) => reg.checksNames(r.call.name))) miss.push(...unknownNames(s, [...sources(), ...ALWAYS_NAMED]));
		// After a post's words, or with no tool behind it, a quote must be
		// the sources' own words.
		if (!ran.length || ran.some((r) => reg.checksQuotes(r.call.name))) miss.push(...misquoted(s, sources()).map((q) => `"${q}"`));
		if (miss.length) return { reason: "ungrounded", ungrounded: miss };
		if (addressesVisitor(s)) return { reason: "voice" };
		if ((shown ? `${shown} ${s}` : s).length > MAX_REPLY) return { reason: "too_long" };
		return { sentence: s };
	};
	/** Checks and shows the held sentences (and `last`, the unfinished one at
	 *  the end of a reply), up to the first that fails. */
	function* release(last = ""): Generator<AskEvent> {
		const all = [...held, last];
		held = [];
		for (const h of all) {
			const v = check(h);
			if ("reason" in v) {
				({ reason, ungrounded: bad } = v);
				return;
			}
			if (v.sentence) yield say(v.sentence);
		}
	}
	/** Shows a checked sentence. */
	const say = (s: string): AskEvent => {
		textId ??= t.id("t");
		const delta = shown ? ` ${s}` : s;
		shown += delta;
		released++;
		return { type: "text", id: textId, delta, by: "model" };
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
			const last = rounds >= maxRounds + (ran.some((r) => reg.extraRound(r.call.name)) ? 1 : 0);
			steps++;
			const m = meter();
			let aborted = false;
			let final: Anthropic.Beta.BetaMessage | undefined;
			const buf = sentences();
			const hold = !ran.length;
			held = [];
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
						if (hold) {
							held.push(sentence);
							continue;
						}
						const v = check(sentence);
						if ("reason" in v) {
							({ reason, ungrounded: bad } = v);
							stopped = true;
							break;
						}
						if (v.sentence) yield say(v.sentence);
					}
					if (stopped) break;
				}
				if (stopped) {
					aborted = true;
					s.abort();
					current = undefined;
				}
				if (!stopped) {
					final = await within(done, Math.min(idleMs, deadline - Date.now()), t.signal);
					current = undefined;
				}
			} catch (e) {
				aborted = true;
				current?.abort();
				current = undefined;
				reason = e instanceof Timeout ? "timeout" : e instanceof Left || t.signal?.aborted ? "left" : "error";
			} finally {
				const line = m.line(step, aborted);
				for (const k of Object.keys(totals) as (keyof typeof totals)[]) totals[k] += m.usage[k] ?? 0;
				opts.onCost?.(costMicros(line.model ?? base.model, m.usage));
				log(JSON.stringify(line));
			}

			if (!final) {
				// Stopped short (a sentence failed, the visitor left, a timeout,
				// an error): what was checked stays, as it would have streamed.
				if (reason !== "left") {
					const why = reason;
					yield* release();
					reason = why ?? reason;
				}
				break;
			}
			const stop = final.stop_reason;
			const content = echo(final.content);
			const uses = content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
			if (stop === "refusal" || stop === "max_tokens") {
				// A refusal that stands, or words (or a tool call) cut off: the
				// unfinished sentence is dropped, and no tool runs.
				yield* release();
				reason = stop;
				break;
			}
			if (stop !== "tool_use" || !uses.length) {
				// The end of the reply: anything held, then its last sentence.
				yield* release(buf.rest());
				if (!released) reason ??= "empty";
				break;
			}
			// Tools come next: words held before them are dropped.
			held = [];
			if (last) {
				reason = "tool_cap";
				break;
			}

			// A round of tools. Words before the calls that never finished a
			// sentence are dropped.
			rounds++;
			const calls: ToolCall[] = [];
			const answers = new Map<string, Anthropic.Beta.BetaToolResultBlockParam>();
			const declines: Anthropic.Beta.BetaToolUseBlock[] = [];
			for (const u of uses) {
				const c = reg.call(u.name, u.input, t.today, u.id);
				if (c) calls.push(c);
				else if (u.name === "about") wantsHelp = true;
				else if (u.name === DECLINE_TOOL.name) declines.push(u);
				else answers.set(u.id, { type: "tool_result", tool_use_id: u.id, is_error: true, content: `That call didn't fit ${u.name}'s input, so it didn't run.` });
			}
			// "who are you": the fixed answer, with nothing more from the model.
			if (wantsHelp && !calls.length && !declines.length) break;
			// Nothing the tools cover: the fixed shrug, with nothing more from
			// the model. The round is kept, so a follow-up knows it declined.
			if (declines.length && !calls.length && !wantsHelp) {
				const r = DeclineInput.safeParse(declines[0]!.input);
				declined = r.success ? r.data.reason : "off_topic";
				record(
					t,
					uses.map((u) => ({ name: u.name, input: u.name === DECLINE_TOOL.name && r.success ? { reason: r.data.reason } : {} })),
					uses.map((u) => (u.name === DECLINE_TOOL.name ? { content: DECLINED } : { content: "Not run alongside decline.", error: true })),
				);
				break;
			}
			wantsHelp = false;
			for (const u of declines)
				answers.set(u.id, { type: "tool_result", tool_use_id: u.id, is_error: true, content: "decline isn't used alongside other tools, so it was ignored." });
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
			// A result too big to keep (writing's posts' text) is kept as its
			// capability's `toHistory` says.
			const kept = new Map(ran.slice(before).map((r) => [r.call.id!, r.remembered] as const));
			record(
				t,
				uses.map((u) => calls.find((c) => c.id === u.id) ?? { name: u.name, input: {} }),
				results.map((r) => ({ content: kept.get(r.tool_use_id) ?? (typeof r.content === "string" ? r.content : ""), error: r.is_error === true })),
			);
			// The whole assistant turn goes back as it came, and every result in
			// one user message.
			messages.push({ role: "assistant", content: content as Anthropic.Beta.BetaContentBlockParam[] }, { role: "user", content: results });
			// A big result before more steps (writing's posts, then quote, then
			// words): a cache breakpoint on it, so the steps after read it from
			// cache instead of paying for it again in full. One at a time: an
			// earlier round's moves here (the lookback still reads its prefix),
			// so system, history and this make three of the four allowed.
			if (ran.slice(before).some((r) => reg.extraRound(r.call.name)) && results.reduce((n, r) => n + (typeof r.content === "string" ? r.content.length : 0), 0) >= CACHE_RESULTS_MIN) {
				for (const b of marked) delete b.cache_control;
				const b = results.at(-1) as Anthropic.Beta.BetaToolResultBlockParam;
				b.cache_control = { type: "ephemeral" };
				marked = [b];
			}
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
				used: released ? "model" : declined ? "decline" : "template",
				...(reason ? { reason } : {}),
				...(declined ? { declined } : {}),
				...(bad ? { ungrounded: bad } : {}),
				sentences: released,
				steps,
				rounds,
				tools: ran.length,
				...totals,
			}),
		);
	}

	// After words: the follow-ups to what ran (or, with no tools behind the
	// words, the static suggestions, which link to what I know). No late
	// card: the model's own words stand, and when it showed no quote it
	// chose not to (a line that isn't his, say), so none is drawn for it.
	if (released) {
		yield followups(t, ran);
		return yield { type: "done" };
	}
	if (wantsHelp) return yield* help(t);
	if (declined && !ran.length) return yield* shrug(t);
	if (ran.some((r) => !r.refused)) {
		// The template speaks: what it quotes, the late card shows.
		yield* lateWidget(t, ran);
		// The fallback: the template sentences of what ran (a refused quote has
		// none). A paragraph of its own if the model's had begun.
		yield { type: "text", id: t.id("t"), delta: templateText(ran), by: "template" };
		yield followups(t, ran);
		return yield { type: "done" };
	}
	if (reason === "error" || reason === "timeout" || reason === "refusal" || reason === "max_tokens") return yield* closing(t, NO_ANSWER);
	return yield* shrug(t);
}
