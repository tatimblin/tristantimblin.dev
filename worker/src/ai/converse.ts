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
//     alongside `decline`, are never shown. A reply with no tool behind it,
//     or after a tool whose results are names (posts, writing: the
//     capability's `names`), must also name nothing (a capitalised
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
// turn ends: with the sentences already shown if there are any; with the
// cards alone when the model chose no words after tools that all drew one;
// otherwise
// with the template sentences of the tools that ran (each capability's
// `toText`), or, with no tools run, the fixed shrug (or "couldn't answer"
// when the model failed). An API error before any tool or word is asked
// once more first. Nothing unchecked ever reaches the visitor.
//
// Logs: one `claude_usage` line per request (its step), and one
// `claude_reply` per turn. Never the question, the reply or visitor data:
// only counts, reasons and the figures a reply made up. (The handler tags
// each line with the conversation id and turn.) Each request's cost goes
// to `onCost`, for the daily budget.

import type Anthropic from "@anthropic-ai/sdk";
import { followups, lateWidget, NO_ANSWER, record, runTools, shrug, closing, templateText, type Model, type Ran, type ToolCall, type Turn } from "../core/ask";
import { DECLINE_TOOL, DeclineInput, SHOW_TOOL, unfit, type Registry } from "../core/capability";
import { offerBook } from "../core/offers";
import type { Transcript } from "@whois/chat-protocol/transcript";
import type { AskEvent } from "@whois/chat-protocol/events";
import { cleanText } from "@whois/chat-protocol/sanitize";
import { costMicros } from "../budget/pricing";
import { grammarRefused, looseTools, MODEL, request, type Log, type MessageStream, type ModelId, type StreamMessage } from "./claude";
import { historyMessages, historySources } from "./history";
import { sentences } from "./sentences";
import { addressesVisitor, fenced, MAX_REPLY, misquoted, ungrounded, unknownNames } from "./grounding";

/** What the model reads back for a decline, in the transcript. */
const DECLINED = "Declined: the visitor was shown the fixed answer listing what I know.";
/** What the model reads after a show that came before its words: the
 *  card is drawn, and the sentence is still owed. */
export const WRITE_NEXT = "Now write your sentence for the visitor; call no more tools.";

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
	/** CHAT_SHOW: the tools offer blocks and the model may override the
	 *  default cards with `show` (core/offers.ts). Off, everything is as it
	 *  was before show. */
	show?: boolean;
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
	let ended = false;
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
				ended = true;
				stop = e.delta?.stop_reason ?? stop;
				take(e.usage);
			}
		},
		line: (step: number, aborted: boolean) => ({ event: "claude_usage", step, model, stop_reason: stop, aborted, ...usage }),
		usage,
		/** The usage to charge: the output count arrives with message_delta, at
		 *  the end, so a step stopped before it is charged its whole max_tokens
		 *  (the most it could have spent) rather than the ~1 token so far. */
		charged: (maxTokens: number) => (ended ? usage : { ...usage, output_tokens: Math.max(usage.output_tokens ?? 0, maxTokens) }),
	};
}

/** Answers with Claude, through `stream` (ai/claude.ts anthropicStream in
 *  the Worker, a fake in tests). */
export const claudeModel =
	(stream: StreamMessage, log: Log = console.log, opts: Omit<ConverseOptions, "stream" | "log"> = {}): Model =>
	(q, turn) =>
		converse(q, turn, { ...opts, stream, log });

export async function* converse(q: string, t: Turn, opts: ConverseOptions): AsyncGenerator<AskEvent> {
	const st = start(q, t, opts);
	// The visitor left: stop the stream now, not at the next event.
	const leave = () => st.current?.abort();
	t.signal?.addEventListener("abort", leave);
	let finished = false;
	try {
		for (let step = 0; ; step++) {
			if (t.signal?.aborted) {
				st.reason = "left";
				break;
			}
			if (Date.now() >= st.deadline) {
				st.reason = "timeout";
				break;
			}
			const last = st.rounds >= st.maxRounds + (st.ran.some((r) => st.reg.extraRound(r.call.name)) ? 1 : 0);
			const buf = sentences();
			// After the last round of tools the step may only write; with show
			// on and blocks offered, write and show (a data tool called is
			// the cap). After a wordless show, only write.
			const only = st.showed || (last && !(st.t.offers?.size ?? 0));
			const final = yield* streamStep(st, step, only, buf);
			if (!final) {
				// An API error before any tool ran or word showed (overloaded, a
				// dropped stream): ask once more rather than "couldn't answer".
				if (st.reason === "error" && !st.retried && !st.ran.length && !st.shown) {
					st.retried = true;
					st.reason = undefined;
					// The strict grammar refused: the same tools, loose, from now on.
					if (grammarRefused(st.failed)) st.base = { ...st.base, tools: looseTools(st.base.tools) };
					continue;
				}
				// Stopped short (a sentence failed, the visitor left, a timeout,
				// an error): what was checked stays, as it would have streamed.
				if (st.reason !== "left") {
					const why = st.reason;
					yield* release(st);
					st.reason = why ?? st.reason;
				}
				break;
			}
			const stop = final.stop_reason;
			const content = echo(final.content);
			const uses = content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
			if (stop === "refusal" || stop === "max_tokens") {
				// A refusal that stands, or words (or a tool call) cut off: the
				// unfinished sentence is dropped, and no tool runs.
				yield* release(st);
				st.reason = stop;
				break;
			}
			if (stop !== "tool_use" || !uses.length) {
				// The end of the reply: anything held, then its last sentence.
				yield* release(st, buf.rest());
				if (!st.released) st.reason ??= "empty";
				break;
			}
			// Show, alone: the turn's last word on the card. The sentence
			// written before it stands, and nothing comes after. With no
			// words yet, its card is drawn and the model is told to write
			// next: every answer has words. Before any block is offered, with
			// no words (a guessed id), it isn't applied: the model is told
			// so, below, and goes on.
			const tail = buf.rest();
			if (st.t.offers && !st.showed && uses.every((u) => u.name === SHOW_TOOL.name) && (st.t.offers.size || st.held.length || tail)) {
				yield* release(st, tail);
				const said = yield* show(st, uses[0]!);
				if (st.released || st.reason) break;
				st.showed = true;
				// Every call gets its result (a second show in the reply isn't run).
				const results = uses.map((u, i): Anthropic.Beta.BetaToolResultBlockParam => (i ? { type: "tool_result", tool_use_id: u.id, is_error: true, content: "Not run: show is once a turn." } : { type: "tool_result", tool_use_id: u.id, content: `${said.replace(/\.?$/, ".")} ${WRITE_NEXT}` }));
				st.messages.push({ role: "assistant", content: content as Anthropic.Beta.BetaContentBlockParam[] }, { role: "user", content: results });
				continue;
			}
			// Tools come next: words held before them are dropped.
			st.held = [];
			if (last || st.showed) {
				st.reason = "tool_cap";
				break;
			}
			if (!(yield* runRound(st, content, uses))) break;
		}
		finished = true;
	} finally {
		// The visitor left mid-stream: stop paying for words nobody reads.
		st.current?.abort();
		t.signal?.removeEventListener("abort", leave);
		if (!finished) st.reason ??= "left";
		st.log(replyLine(st));
	}
	return yield* ending(st);
}

/** One turn's state, shared by its steps. */
interface State {
	t: Turn;
	reg: Registry;
	stream: StreamMessage;
	log: Log;
	onCost?: (micros: number) => void;
	maxRounds: number;
	idleMs: number;
	deadline: number;
	base: ReturnType<typeof request>;
	/** The request's messages: the conversation so far, the question, then
	 *  this turn's rounds. */
	messages: Anthropic.Beta.BetaMessageParam[];
	/** The earlier turns' tool results. */
	earlier: string[];
	ran: Ran[];
	// The reply as shown: one paragraph, one id, a sentence per delta.
	textId?: string;
	shown: string;
	released: number;
	// Sentences held back: before any tool has run this turn, a step's words
	// wait for its end, unchecked, so words written alongside a decline (or
	// before the first tools) are never shown, and never fail the
	// turn. They're checked when they're released.
	held: string[];
	reason?: Reason;
	bad?: string[];
	declined?: string;
	/** What the declined question asked about, as the model put it (the
	 *  shrug's 404 slug, ask.ts slugOf). */
	missing?: string;
	rounds: number;
	steps: number;
	/** The first step failed with an API error and was asked again. */
	retried?: boolean;
	/** Why the last step failed, as logged. */
	failed?: string;
	/** This turn's tool results that carry a cache breakpoint (at most one). */
	marked: Anthropic.Beta.BetaToolResultBlockParam[];
	totals: { input_tokens: number; output_tokens: number; cache_read_input_tokens: number; cache_creation_input_tokens: number };
	/** The request streaming now, if any. */
	current?: MessageStream;
	/** Show came before any words: its card is drawn, and the next step
	 *  may only write. */
	showed: boolean;
}

/** A turn's state before its first step: the request it builds on, and its
 *  messages (the conversation so far, its last block marked for the cache,
 *  then the question). */
function start(q: string, t: Turn, opts: ConverseOptions): State {
	const reg = t.registry;
	const show = opts.show === true;
	if (show) t.offers = offerBook();
	return {
		t,
		reg,
		stream: opts.stream,
		log: opts.log ?? console.log,
		onCost: opts.onCost,
		maxRounds: opts.maxRounds ?? MAX_ROUNDS,
		idleMs: opts.idleMs ?? IDLE_MS,
		deadline: Date.now() + (opts.deadlineMs ?? DEADLINE_MS),
		base: request(t.today, reg, opts.model ?? MODEL, show),
		messages: [...historyMessages(show ? t.history : unshown(t.history), reg.toolUse), { role: "user", content: `Today is ${t.today}.\n\n${fenced(q)}` }],
		earlier: historySources(t.history),
		ran: [],
		shown: "",
		released: 0,
		held: [],
		rounds: 0,
		steps: 0,
		marked: [],
		showed: false,
		totals: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
	};
}

/** A conversation without its show rounds, for a turn with show off (the
 *  flag turned off within a session's day): no call to a tool it lacks. */
const unshown = (h: Transcript): Transcript =>
	h.map((turn) => ({
		...turn,
		rounds: turn.rounds.flatMap((r) => {
			const keep = r.calls.flatMap((c, i) => (c.name === SHOW_TOOL.name ? [] : [i]));
			if (keep.length === r.calls.length) return [r];
			return keep.length ? [{ calls: keep.map((i) => r.calls[i]!), results: keep.map((i) => r.results[i]!) }] : [];
		}),
	}));

/** What the reply may state: every fact of every tool so far, their
 *  template sentences, the blocks they offered (show on: the model reads
 *  their labels, and may show one), the earlier turns' tool results, and
 *  the date. */
const sources = (st: State) => [...st.ran.flatMap((r) => [...r.facts, r.text]), ...(st.t.offers?.texts() ?? []), ...st.earlier, st.t.today];

/** A sentence as it would show, or why it can't. Its numbers and dates
 *  must come from the sources; after posts or writing, or with no tool
 *  behind it, its names too (their facts are text, and a reply with no
 *  tool has nothing but earlier results to stand on); and it speaks as
 *  Tristan, never of his data as the visitor's. */
function check(st: State, raw: string): { sentence: string } | { reason: Reason; ungrounded?: string[] } {
	const s = cleanText(raw).trim();
	if (!s) return { sentence: "" };
	const { ran, reg } = st;
	const miss = ungrounded(s, sources(st));
	if (!ran.length || ran.some((r) => reg.checksNames(r.call.name))) miss.push(...unknownNames(s, [...sources(st), ...ALWAYS_NAMED]));
	// After a post's words, or with no tool behind it, a quote must be
	// the sources' own words.
	if (!ran.length || ran.some((r) => reg.checksQuotes(r.call.name))) miss.push(...misquoted(s, sources(st)).map((q) => `"${q}"`));
	if (miss.length) return { reason: "ungrounded", ungrounded: miss };
	if (addressesVisitor(s)) return { reason: "voice" };
	if ((st.shown ? `${st.shown} ${s}` : s).length > MAX_REPLY) return { reason: "too_long" };
	return { sentence: s };
}

/** Checks and shows the held sentences (and `last`, the unfinished one at
 *  the end of a reply), up to the first that fails. */
function* release(st: State, last = ""): Generator<AskEvent> {
	const all = [...st.held, last];
	st.held = [];
	for (const h of all) {
		const v = check(st, h);
		if ("reason" in v) {
			({ reason: st.reason, ungrounded: st.bad } = v);
			return;
		}
		if (v.sentence) yield say(st, v.sentence);
	}
}

/** What stopped a step, for its log line: the API's status and message
 *  (a 400 says which part of the request it refused), or the timeout. Cut
 *  short: the line is for a person reading Workers Logs. */
export function whyFailed(e: unknown): string {
	if (e instanceof Timeout) return "timeout: no event within the idle limit or the turn's deadline";
	const status = typeof e === "object" && e !== null && "status" in e ? (e as { status?: unknown }).status : undefined;
	const message = e instanceof Error ? e.message : String(e);
	return `${status ?? "no status"}: ${message}`.slice(0, 400);
}

/** Shows a checked sentence. */
function say(st: State, s: string): AskEvent {
	st.textId ??= st.t.id("t");
	const delta = st.shown ? ` ${s}` : s;
	st.shown += delta;
	st.released++;
	return { type: "text", id: st.textId, delta, by: "model" };
}

/** One step: one streaming request, its sentences shown (or held) as they
 *  pass the check, and its usage logged and priced. Returns the whole
 *  message, or nothing when it stopped short (`st.reason` says why, if
 *  anything does). */
async function* streamStep(st: State, step: number, only: boolean, buf: ReturnType<typeof sentences>): AsyncGenerator<AskEvent, Anthropic.Beta.BetaMessage | undefined> {
	const { t } = st;
	st.steps++;
	const m = meter();
	let aborted = false;
	let failed: string | undefined;
	let final: Anthropic.Beta.BetaMessage | undefined;
	const hold = !st.ran.length;
	st.held = [];
	try {
		const s = (st.current = st.stream({ ...st.base, messages: st.messages, ...(only ? { tool_choice: { type: "none" as const } } : {}) }));
		const done = s.finalMessage();
		done.catch(() => {});
		const it = s[Symbol.asyncIterator]();
		let stopped = false;
		for (;;) {
			const r = await within(it.next(), Math.min(st.idleMs, st.deadline - Date.now()), t.signal);
			if (r.done) break;
			m.see(r.value);
			const e = r.value;
			if (e.type !== "content_block_delta" || e.delta.type !== "text_delta") continue;
			for (const sentence of buf.push(e.delta.text)) {
				if (hold) {
					st.held.push(sentence);
					continue;
				}
				const v = check(st, sentence);
				if ("reason" in v) {
					({ reason: st.reason, ungrounded: st.bad } = v);
					stopped = true;
					break;
				}
				if (v.sentence) yield say(st, v.sentence);
			}
			if (stopped) break;
		}
		if (stopped) {
			aborted = true;
			s.abort();
			st.current = undefined;
		}
		if (!stopped) {
			final = await within(done, Math.min(st.idleMs, st.deadline - Date.now()), t.signal);
			st.current = undefined;
		}
	} catch (e) {
		aborted = true;
		st.current?.abort();
		st.current = undefined;
		st.reason = e instanceof Timeout ? "timeout" : e instanceof Left || t.signal?.aborted ? "left" : "error";
		if (st.reason !== "left") st.failed = failed = whyFailed(e);
	} finally {
		const line = { ...m.line(step, aborted), ...(failed ? { error: failed } : {}) };
		for (const k of Object.keys(st.totals) as (keyof State["totals"])[]) st.totals[k] += m.usage[k] ?? 0;
		st.onCost?.(costMicros(line.model ?? st.base.model, m.charged(st.base.max_tokens)));
		st.log(JSON.stringify(line));
	}
	return final;
}

/** A round of tools: runs the model's calls, records the round, and puts
 *  the calls and their results on the messages for the next step. Returns
 *  whether there is a next step (not after `decline` alone, or
 *  once the visitor has left). Words before the calls that never finished
 *  a sentence are dropped. */
async function* runRound(st: State, content: Anthropic.Beta.BetaContentBlock[], uses: Anthropic.Beta.BetaToolUseBlock[]): AsyncGenerator<AskEvent, boolean> {
	const { t, reg, ran } = st;
	st.rounds++;
	const calls: ToolCall[] = [];
	const answers = new Map<string, Anthropic.Beta.BetaToolResultBlockParam>();
	const declines: Anthropic.Beta.BetaToolUseBlock[] = [];
	for (const u of uses) {
		const c = reg.use(u.name, u.input, t.today, u.id);
		if (c && "call" in c) calls.push(c.call);
		else if (u.name === DECLINE_TOOL.name) declines.push(u);
		// Show beside the tools whose results it would pick from: their ids
		// aren't known yet.
		else if (st.t.offers && u.name === SHOW_TOOL.name)
			answers.set(u.id, { type: "tool_result", tool_use_id: u.id, is_error: true, content: "show picks from blocks tools have offered this turn, after they return; it was ignored." });
		else answers.set(u.id, { type: "tool_result", tool_use_id: u.id, is_error: true, content: unfit(u.name, c?.error) });
	}
	// Nothing the tools cover: the fixed shrug, with nothing more from
	// the model. The round is kept, so a follow-up knows it declined.
	if (declines.length && !calls.length) {
		const r = DeclineInput.safeParse(declines[0]!.input);
		st.declined = r.success ? r.data.reason : "off_topic";
		// Named in the 404 only when it's data I don't have: a private,
		// opinion, off-topic or rule-changing question's subject is what
		// the visitor chose, so it isn't echoed.
		if (r.success && r.data.reason === "not_uploaded") st.missing = r.data.subject;
		record(
			t,
			uses.map((u) => ({ name: u.name, input: u.name === DECLINE_TOOL.name && r.success ? { reason: r.data.reason } : {} })),
			uses.map((u) => (u.name === DECLINE_TOOL.name ? { content: DECLINED } : { content: "Not run alongside decline.", error: true })),
		);
		return false;
	}
	for (const u of declines)
		answers.set(u.id, { type: "tool_result", tool_use_id: u.id, is_error: true, content: "decline isn't used alongside other tools, so it was ignored." });
	const before = ran.length;
	yield* runTools(t, calls, ran);
	if (t.signal?.aborted) {
		st.reason = "left";
		return false;
	}
	for (const r of ran.slice(before))
		answers.set(r.call.id!, { type: "tool_result", tool_use_id: r.call.id!, content: r.content, ...(r.ok ? {} : { is_error: true }) });
	const results = uses.map(
		(u) =>
			answers.get(u.id) ?? { type: "tool_result" as const, tool_use_id: u.id, is_error: true, content: "Not run." },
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
	st.messages.push({ role: "assistant", content: content as Anthropic.Beta.BetaContentBlockParam[] }, { role: "user", content: results });
	if (ran.slice(before).some((r) => reg.extraRound(r.call.name))) markCache(st, results);
	return true;
}

/** The model's show (CHAT_SHOW on), once a turn: its card in place of
 *  the defaults (core/offers.ts), or none, or, for ids this turn didn't
 *  offer or a call that doesn't parse, the defaults kept. Recorded as a
 *  round of its own, so the next turn knows what was on screen, but not
 *  counted as one. Returns what the model reads of it. */
function* show(st: State, u: Anthropic.Beta.BetaToolUseBlock): Generator<AskEvent, string> {
	const { t } = st;
	const { events, said, ok, ids } = t.offers!.show(u.input, () => t.id("w"));
	yield* events;
	// No card left: the template speaks, as for a turn that drew none.
	if (events.length && !events.some((e) => e.type === "widget")) t.drew = false;
	record(t, [{ name: SHOW_TOOL.name, input: ids ? { ids } : {} }], [{ content: said, error: !ok }]);
	return said;
}

/** A big result before more steps (writing's posts, then quote, then
 *  words): a cache breakpoint on it, so the steps after read it from
 *  cache instead of paying for it again in full. One at a time: an
 *  earlier round's moves here (the lookback still reads its prefix),
 *  so system, history and this make three of the four allowed. */
function markCache(st: State, results: Anthropic.Beta.BetaToolResultBlockParam[]) {
	if (results.reduce((n, r) => n + (typeof r.content === "string" ? r.content.length : 0), 0) < CACHE_RESULTS_MIN) return;
	for (const b of st.marked) delete b.cache_control;
	const b = results.at(-1)!;
	b.cache_control = { type: "ephemeral" };
	st.marked = [b];
}

/** A reply the model ended with no words, after tools that all ran and
 *  drew a card: the card is the answer, with no template under it. Never
 *  after a show: it was told to write, so silence gets the template. */
const cardOnly = (st: State) => st.reason === "empty" && !st.showed && !st.released && st.t.drew === true && st.ran.length > 0 && st.ran.every((r) => r.ok);

/** The turn's `claude_reply` log line: counts and reasons, never words. */
function replyLine(st: State): string {
	return JSON.stringify({
		event: "claude_reply",
		used: st.released ? "model" : st.declined ? "decline" : cardOnly(st) ? "card" : "template",
		...(st.reason ? { reason: st.reason } : {}),
		...(st.declined ? { declined: st.declined } : {}),
		...(st.bad ? { ungrounded: st.bad } : {}),
		sentences: st.released,
		steps: st.steps,
		rounds: st.rounds,
		tools: st.ran.length,
		...(st.retried ? { retried: true } : {}),
		...st.totals,
	});
}

/** How the turn ends, after the model's last step. After words: the
 *  follow-ups to what ran (or, with no tools behind the words, the static
 *  suggestions, which link to what I know). No late card: the model's own
 *  words stand, and when it showed no quote it chose not to (a line that
 *  isn't his, say), so none is drawn for it. Otherwise the fixed answers,
 *  or the template sentences of what ran. */
async function* ending(st: State): AsyncGenerator<AskEvent> {
	const { t, ran } = st;
	if (st.released) {
		yield followups(t, ran);
		return yield { type: "done" };
	}
	if (st.declined && !ran.length) return yield* shrug(t, st.missing);
	// The card says it all: no words, by choice, after tools that all ran
	// and drew their cards.
	if (cardOnly(st)) {
		yield followups(t, ran);
		return yield { type: "done" };
	}
	if (ran.some((r) => !r.refused)) {
		// The template speaks: what it quotes, the late card shows.
		yield* lateWidget(t, ran);
		// The fallback: the template sentences of what ran (a refused quote has
		// none). A paragraph of its own if the model's had begun.
		yield { type: "text", id: t.id("t"), delta: templateText(ran), by: "template" };
		yield followups(t, ran);
		return yield { type: "done" };
	}
	const reason = st.reason;
	if (reason === "error" || reason === "timeout" || reason === "refusal" || reason === "max_tokens") return yield* closing(t, NO_ANSWER);
	return yield* shrug(t);
}
