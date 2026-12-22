// The core: a question in, a stream of events out. Every surface calls this
// one function: the /ask Worker (src/handler.ts), the website's terminal when
// no Worker is set (src/chat/client.ts), and later an SSH server.
// Capabilities read data through a `Load` (core/source.ts), so each surface
// supplies its own way to reach the datasets and live feeds. What the core can talk
// about is the capability registry (src/capabilities/index.ts).
//
// A typed question is answered by a model, and only by a model: the
// conversation loop (src/ai/converse.ts) streams its events after `start`,
// using the helpers below for the tools, widgets and fixed answers. The
// suggested questions skip the model and run fixed tools, so clicking one
// costs nothing and works even with the model off.

import { REGISTRY } from "../capabilities";
import { things, type Outcome, type Registry, type ToolCall, type Widget } from "./capability";
import { headingText, ids, MAX_QUESTION, type AskEvent, type HeadingRun, type SuggestEvent } from "@whois/chat-protocol/events";
import { topics } from "@whois/chat-protocol/cards";
import { Slug, type TopicsData } from "@whois/chat-protocol/cards/topics";
import { localDate } from "@whois/domain/time";
import { cleanLine } from "@whois/chat-protocol/sanitize";
import { turnRecord } from "./transcript";
import type { Transcript, TranscriptRound, TranscriptTurn } from "@whois/chat-protocol/transcript";

import type { Load } from "./source";
import type { OfferBook } from "./offers";
import type { SessionPort } from "./capability";

export type { Outcome, ToolCall } from "./capability";
export type { Load } from "./source";

/** One answer being built: where data comes from, the date, the registry
 *  and the stream's ids. */
export interface Turn {
	load: Load;
	/** "YYYY-MM-DD": what "last month" is relative to. */
	today: string;
	registry: Registry;
	id: Ids;
	/** Whether a widget has been drawn this turn (a late widget then isn't). */
	drew?: boolean;
	/** The conversation before this question (verified), oldest first. */
	history: Transcript;
	/** This turn's rounds of tools, as they ran: what the transcript keeps. */
	rounds: TranscriptRound[];
	/** Fires when the visitor has gone: stop the model. */
	signal?: AbortSignal;
	/** Opens the request's session for a tool that changes it. */
	session?: () => SessionPort;
	/** CHAT_SHOW on: the blocks the tools offer this turn, for the model's
	 *  show (core/offers.ts). Absent, the cards draw as they always have. */
	offers?: OfferBook;
}

/** The session a request's turn runs in (session/port.ts
 *  requestSession): its id, the turn's number, when it expires (for the
 *  answer's `session` event), and its port for a tool that changes it. */
export interface RequestSession {
	id: string;
	turn: number;
	expiresAt: number;
	open(): SessionPort;
}

/** Answers a typed question: every event after `start`, ending with `done`
 *  (src/ai/converse.ts). It shouldn't throw; if it throws before saying
 *  anything, the visitor is told it couldn't answer. */
export type Model = (question: string, turn: Turn) => AsyncGenerator<AskEvent>;

export interface AskOptions {
	/** "YYYY-MM-DD": what "last month" is relative to. */
	today?: string;
	/** Answers typed questions. Without one, they get `unavailable`. */
	model?: Model;
	/** What a typed question gets when there's no model to answer it. */
	unavailable?: string;
	/** A typed question over a limit (the visitor's rate, the conversation's
	 *  length): a `limit` event instead of the model. Suggestions still
	 *  answer. */
	limit?: Limit;
	/** What the core can talk about. The site's registry by default. */
	registry?: Registry;
	/** The conversation so far (already verified): a model reads it before
	 *  the question. */
	history?: Transcript;
	/** Called once the answer is complete, just before `done`, with the turn
	 *  as the transcript keeps it (null for one with nothing to keep, an
	 *  empty question); the events it returns (the signed `state`) go out
	 *  before `done`. */
	onTurn?: (turn: TranscriptTurn | null) => Promise<AskEvent[]> | AskEvent[];
	/** A dim note to show first ("starting a new conversation"). */
	note?: string;
	/** Fires when the visitor has gone. */
	signal?: AbortSignal;
	/** The request's session: the answer names it first (a `session`
	 *  event right after `start`), and tools that change something change
	 *  it there. */
	session?: RequestSession;
}

/** Why a typed question gets no model, and what the visitor reads. */
export interface Limit {
	reason: "rate" | "budget" | "turns";
	text: string;
}


export const NOT_ON = "Typed questions need the AI, and it isn't switched on yet. Try one of the suggestions.";
export const NO_ANSWER = "I couldn't come up with an answer just now. Try again in a moment, or pick a suggestion.";

// WHEN A HEADING SHOWS. By how much the thing matters to Tristan, not by
// how much there is to say. A heading is for who he is: the opening, "who
// are you", and later where he's worked, what he's building, what he's
// written, with the places or projects as links and the detail as body text
// (a bulleted list is fine) under it. Everyday data (bike stats, what's
// playing) never gets one: no "My bike stats are" above a widget. So at most
// one heading per answer, never on an answer with a widget, and always with
// body text under it. Help and the shrug ("404 … not found") have none:
// they draw the topics tree (topics@1), each topic's question a link, so a
// dead end leads to what I do know.

/** The opening's heading, from what the registry knows. */
const openingHeading = (reg: Registry): HeadingRun[] => [{ text: `Hi, I'm an uploaded copy of Tristan. So far I know ${things(reg.topical.length)} about him: ` }, ...reg.knows()];

/** The help answer's line over its tree. */
export const HELP_TEXT = "I'm an uploaded copy of Tristan. Ask about any of these.";

/** The opening's plain line, which the page shows over its first
 *  suggestions. */
const OPENING_TEXT = "Hi, I'm an uploaded copy of Tristan. Ask me something, or start with one of these.";

/** The opening's suggestions: five, one a topic, so the first paint stays
 *  short. */
export const OPENING_SUGGESTIONS = ["rides.lifetime", "music.now", "about.work", "movies.next", "posts.latest"];

export type Ids = ReturnType<typeof ids>;

const start = (id: Ids): AskEvent => ({ type: "start", v: 2, id: id("m") });

const suggestEvent = (id: Ids, items: { id: string; label: string }[]): AskEvent => ({
	type: "suggest",
	id: id("s"),
	items: items.map((s) => ({ ...s, action: { type: "ask", prompt: s.label } })),
});

/** Every call the conversation has made, this turn's so far included:
 *  what a suggestion must not ask again. */
const askedCalls = (t: Turn): ToolCall[] => [...t.history.flatMap((turn) => turn.rounds), ...t.rounds].flatMap((r) => r.calls.map((c) => ({ name: c.name, input: c.input as Record<string, unknown> })));

/** The suggestions after an answer that ran `ran` (or none): the
 *  registry's `next`, never a question already asked; help when every
 *  question has been. */
function suggest(t: Turn, ran: Ran[] = []): AskEvent {
	const items = t.registry.next(
		ran.filter((r) => r.ok),
		t.today,
		askedCalls(t),
		OPENING_SUGGESTIONS,
	);
	return suggestEvent(t.id, items.length ? items : t.registry.suggestions.filter((s) => s.id === "help"));
}

/** The first thing the terminal says. A model can write this nightly later. */
export async function* opening(reg: Registry = REGISTRY): AsyncGenerator<AskEvent> {
	const id = ids();
	yield start(id);
	yield { type: "heading", id: id("h"), runs: openingHeading(reg) };
	yield { type: "text", id: id("t"), delta: OPENING_TEXT };
	yield suggestEvent(id, reg === REGISTRY ? OPENING_SUGGESTIONS.flatMap((o) => reg.suggestions.filter((s) => s.id === o)) : reg.suggestions);
	yield { type: "done" };
}

/** Ends an answer with words of its own, then the suggestions. */
export async function* closing(t: Turn, text: string): AsyncGenerator<AskEvent> {
	yield { type: "text", id: t.id("t"), delta: text };
	yield suggest(t);
	yield { type: "done" };
}

/** A typed question refused for a limit: the plain `limit` line, then the
 *  suggestions, which still answer. */
export async function* limited(t: Turn, l: Limit): AsyncGenerator<AskEvent> {
	yield { type: "limit", reason: l.reason, text: l.text };
	yield suggest(t);
	yield { type: "done" };
}

/** What's known, as the topics@1 tree: the help and shrug answers' card
 *  (a fixed answer's, so no tool line), then the suggestions less the
 *  ones its rows already ask, and less help itself: maybe none. */
function* tree(t: Turn, missing?: TopicsData["missing"]): Generator<AskEvent> {
	const data = t.registry.tree();
	const w = topics.make({ ...(missing ? { missing } : {}), ...data });
	yield { type: "widget", id: t.id("w"), kind: w.kind, v: w.v, status: "ready", data: w.data, text: w.text };
	const asked = new Set(data.items.map((i) => i.ask.toLowerCase()));
	const s = suggest(t) as SuggestEvent;
	yield { ...s, items: s.items.filter((i) => i.id !== "help" && !asked.has(i.label.toLowerCase())) };
}

/** The fixed answer to "who are you" and "help": a line, then the tree. */
export async function* help(t: Turn): AsyncGenerator<AskEvent> {
	yield { type: "text", id: t.id("t"), delta: HELP_TEXT };
	yield* tree(t);
	yield { type: "done" };
}

/** `subject` as the 404's slug ("favorite-color"), or undefined when it
 *  makes no sensible one: one to three plain words, each starting with a
 *  letter (topics@1's Slug), nothing else. */
export function slugOf(subject: string | undefined): string | undefined {
	const s = (subject ?? "")
		.trim()
		.toLowerCase()
		.replace(/[\s_]+/g, "-")
		.replace(/^-+|-+$/g, "");
	return Slug.safeParse(s).success ? s : undefined;
}

/** The fixed answer to anything the tools don't cover: the tree, under a
 *  404 for what was asked (its slug, when the model gave a sensible one:
 *  converse passes one only for data I don't have, never for what a
 *  visitor could steer it to name). */
export async function* shrug(t: Turn, subject?: string): AsyncGenerator<AskEvent> {
	const slug = slugOf(subject);
	yield* tree(t, slug ? { slug } : {});
	yield { type: "done" };
}

/** What to ask next, after an answer that ran tools: mostly the deeper
 *  questions of the topic that answered, then other topics, never one the
 *  conversation has asked (`suggest`, the registry's `next`). Never
 *  model-written, so it costs no tokens and no round, and can't be steered
 *  by the question. */
export const followups = (t: Turn, ran: Ran[]): AskEvent => suggest(t, ran);

/** A tool call after it ran: its outcome, what it draws, and the id of its
 *  tool line. */
export type Ran = Outcome & { widgets: Widget[]; line: string };

/** Runs calls (already parsed by the registry) at once, and tells the
 *  visitor as it goes: every tool line `running`, then, in call order as
 *  each result is in, its line `done` or `error` and its widget. Results are pushed onto
 *  `ran`. In call order, so the same answer always has the same ids. */
export async function* runTools(t: Turn, calls: ToolCall[], ran: Ran[]): AsyncGenerator<AskEvent> {
	const lines = calls.map((call) => ({ type: "tool", id: t.id("c"), name: call.name, args: t.registry.args(call, t.today) }) as const);
	// Each call sees the calls before this round (quote checks against what
	// writing read) and the conversation so far.
	const turn = { ran: ran.map((r) => ({ name: r.call.name, ok: r.ok, result: r.result })), history: t.history };
	const pending = calls.map((call) => t.registry.run(call, { load: t.load, today: t.today, turn, ...(t.session ? { session: t.session } : {}), ...(t.offers ? { offering: true } : {}) }));
	// Nothing may reject unawaited if the visitor leaves early.
	for (const p of pending) p.catch(() => {});
	for (const line of lines) yield { ...line, state: "running" };
	for (const [i, line] of lines.entries()) {
		const out = await pending[i]!;
		const r: Ran = { ...out, line: line.id };
		ran.push(r);
		yield { ...line, state: out.ok ? "done" : "error" };
		const draws = t.offers ? offer(t, t.offers, r) : out.widgets.map((widget) => ({ id: t.id("w"), widget }));
		for (const { id, widget: w } of draws) {
			const { kind, v, data, text } = w;
			t.drew = true;
			yield { type: "widget", id, tool: line.id, kind, v, status: "ready", data, text };
		}
	}
}

/** A result's offers (CHAT_SHOW on): the defaults to draw, within the
 *  caps, and its `blocks` added to what the model reads; what history
 *  keeps (`remembered`) stays without them, so no id outlives its turn. */
function offer(t: Turn, book: OfferBook, r: Ran) {
	const { draw, listed } = book.take(t.registry.offered(r), () => t.id("w"));
	if (listed.length) {
		r.remembered ??= r.content;
		r.content = JSON.stringify({ ...(JSON.parse(r.content) as object), blocks: listed });
	}
	return draw;
}

/** The late widget, for a turn that ran tools, drew nothing and speaks in
 *  the template's words (the free path, or a model's failed): the first
 *  call's capability's `lateWidget` (writing's best line, which its
 *  template quotes). Nothing when a widget was drawn, or none has one. */
export function* lateWidget(t: Turn, ran: Ran[]): Generator<AskEvent> {
	if (t.drew) return;
	const late = t.registry.late(ran);
	if (!late) return;
	t.drew = true;
	const { widget: w, from } = late;
	yield { type: "widget", id: t.id("w"), tool: from.line, kind: w.kind, v: w.v, status: "ready", data: w.data, text: w.text };
}

/** The template sentences for what ran: the no-model voice, and the
 *  fallback when a model's words can't be shown. */
export const templateText = (ran: Ran[]) =>
	ran
		.map((r) => r.text)
		.filter(Boolean)
		.join(" ");

/** The words an answer showed, as the transcript keeps them: its headings
 *  and its paragraphs, in order. */
/** An answer's words as they're said: its text and headings, and the other
 *  events in `also` (a limit's words, by default), each a paragraph, joined
 *  by `sep`. ask's turn record keeps them; a2a.ts replies with them. */
export function shown(also: readonly AskEvent["type"][] = ["limit"], sep = " ") {
	const parts = new Map<string, string>();
	return {
		see(e: AskEvent) {
			if (e.type === "text") parts.set(e.id, (parts.get(e.id) ?? "") + e.delta);
			else if (e.type === "heading") parts.set(e.id, headingText(e));
			// A fixed answer's card (the help and shrug tree, no tool behind
			// it) is its words.
			else if (e.type === "widget" && !e.tool && e.kind === "topics") parts.set(e.id, e.text);
			else if (also.includes(e.type) && "text" in e) parts.set(`${e.type}${parts.size}`, e.text);
		},
		text: () => [...parts.values()].map((p) => p.trim()).filter(Boolean).join(sep),
	};
}

/** Answers a question: `start`, the answer, then (with `onTurn`) the turn's
 *  record handed over and its events, then `done`. */
export async function* ask(question: string, load: Load, opts: AskOptions = {}): AsyncGenerator<AskEvent> {
	const reg = opts.registry ?? REGISTRY;
	// One line, without escapes or invisible characters, for the model and
	// for matching a suggestion.
	const q = cleanLine(question.slice(0, MAX_QUESTION), { collapse: true });
	const today = opts.today ?? localDate();
	const t: Turn = { load, today, registry: reg, id: ids(), history: opts.history ?? [], rounds: [], signal: opts.signal };
	if (opts.session) t.session = opts.session.open;
	yield start(t.id);
	const s = opts.session;
	if (s) yield { type: "session", id: t.id("k"), session: s.id, expiresAt: s.expiresAt, turn: s.turn };
	if (opts.note) yield { type: "note", id: t.id("n"), text: opts.note };
	const words = shown();
	for await (const e of answer(q, t, opts)) {
		if (e.type === "done") {
			if (opts.onTurn) yield* await opts.onTurn(q ? turnRecord(q, t.rounds, words.text()) : null);
			return yield e;
		}
		words.see(e);
		yield e;
	}
}

/** Records a round of tools that ran, for the transcript. */
export function record(t: Turn, calls: ToolCall[], results: { content: string; error?: boolean }[]) {
	if (!calls.length) return;
	t.rounds.push({
		calls: calls.map((c) => ({ name: c.name, input: c.input as TranscriptRound["calls"][number]["input"] })),
		results: results.map((r) => ({ content: r.content, ...(r.error ? { error: true } : {}) })),
	});
}

async function* answer(q: string, t: Turn, opts: AskOptions): AsyncGenerator<AskEvent> {
	const { today, registry: reg } = t;

	const fixed = q ? reg.suggestion(q, today) : { id: "help", help: true as const };
	if (fixed && "help" in fixed) return yield* help(t);
	if (fixed) {
		const ran: Ran[] = [];
		yield* runTools(t, fixed.calls, ran);
		yield* lateWidget(t, ran);
		record(t, ran.map((r) => r.call), ran.map((r) => ({ content: r.remembered ?? r.content, error: !r.ok })));
		yield { type: "text", id: t.id("t"), delta: templateText(ran), by: "template" };
		// A clicked suggestion moves the buttons on too: what's next from
		// here, never what was just asked.
		yield followups(t, ran);
		return yield { type: "done" };
	}
	if (opts.limit) return yield* limited(t, opts.limit);
	if (!opts.model) return yield* closing(t, opts.unavailable ?? NOT_ON);
	let said = false;
	try {
		for await (const e of opts.model(q, t)) {
			said = true;
			yield e;
		}
	} catch {
		if (said) return yield { type: "done" };
		return yield* closing(t, NO_ANSWER);
	}
}
