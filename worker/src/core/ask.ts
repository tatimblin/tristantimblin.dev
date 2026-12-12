// The core: a question in, a stream of events out. Every surface calls this
// one function: the /ask Worker (src/handler.ts), the website's terminal when
// no Worker is set (src/terminal/client.ts), and later an SSH server.
// Capabilities read data through a `Load` (core/source.ts), so each surface
// supplies its own way to reach the datasets and live feeds. What the core can talk
// about is the capability registry (src/capabilities/index.ts).
//
// A typed question is answered by a model, and only by a model: it picks the
// tools (or says the question is about what I can do, or about something I
// don't know yet), then writes a line from what the tools returned. The
// suggested questions skip the model and run fixed tools, so clicking one
// costs nothing and works even with the model off.

import { REGISTRY } from "../capabilities";
import { things, type Outcome, type Registry, type ToolCall } from "./capability";
import { ids, type AskEvent, type HeadingRun } from "./events";
import { cleanLine, cleanText } from "./sanitize";

import type { Load } from "./source";

export type { Outcome, ToolCall } from "./capability";
export type { Load } from "./source";

/** What a model makes of a question: tools to run and then a line to write
 *  about their results (`write` returning null keeps the templates' words),
 *  "help" for questions about what I can do, or "none" for anything else. */
export type ModelStep =
	| { kind: "tools"; calls: ToolCall[]; write: (outcomes: Outcome[], fallback: string) => Promise<string | null> }
	| { kind: "help" }
	| { kind: "none" };

/** A model that reads the question and picks the step: Claude
 *  (src/ai/claude.ts, the default) or Workers AI (src/ai/workers-ai.ts). It
 *  throws when it can't answer, and the visitor is told so. */
export type Model = (question: string, today: string) => Promise<ModelStep>;

export interface AskOptions {
	/** "YYYY-MM-DD": what "last month" is relative to. */
	today?: string;
	/** Answers typed questions. Without one, they get `unavailable`. */
	model?: Model;
	/** What a typed question gets when there's no model to answer it. */
	unavailable?: string;
	/** What the core can talk about. The site's registry by default. */
	registry?: Registry;
}

/** The suggested questions, as offered under an answer, help last. */
export const SUGGESTIONS = REGISTRY.suggestions.map((s) => s.label);

export const MAX_QUESTION = 200;

/** How long the model gets to pick a step, and then to write. Past either,
 *  the visitor gets the "couldn't answer" line or the template's words. */
export const PICK_MS = 8000;
export const WRITE_MS = 8000;

export const NOT_ON = "Typed questions need the AI, and it isn't switched on yet. Try one of the suggestions.";
export const NO_ANSWER = "I couldn't come up with an answer just now. Try again in a moment, or pick a suggestion.";

// STICKERS. One of Tristan's drawings gets slapped on a widget only when it
// is plainly about the same thing, like the bike wheel on a ride count: a
// capability's `sticker`. At most one per answer, and none when no drawing
// fits: music has none yet.

// WHEN A HEADING SHOWS. By how much the thing matters to Tristan, not by
// how much there is to say. A heading is for who he is: the opening, "who
// are you", and later where he's worked, what he's building, what he's
// written, with the places or projects as links and the detail as body text
// (a bulleted list is fine) under it. Everyday data (bike stats, what's
// playing) never gets one: no "My bike stats are" above a widget. So at most
// one heading per answer, never on an answer with a widget, and always with
// body text under it. The "I don't know about that yet" answer gets one too,
// so a dead end links to what I do know.

/** The opening, help and shrug copy, from what the registry knows. */
function copy(reg: Registry) {
	const knows = reg.knows();
	return {
		opening: [{ text: `Hi, I'm an uploaded copy of Tristan. So far I know ${things(reg.capabilities.length)} about him: ` }, ...knows],
		help: [{ text: "I'm an uploaded copy of Tristan, and so far I know " }, ...knows],
		shrug: [{ text: "I don't know about that yet. So far I only know " }, ...knows],
		helpText: `${reg.help()} More of me is still uploading.`,
	} satisfies Record<string, HeadingRun[] | string>;
}

const OPENING_TEXT = "Click either, or ask me something below.";

const SHRUG = "More of me is still uploading.";

/** True for a question the terminal suggests: it never reaches the model. */
export const isSuggestion = (q: string, reg: Registry = REGISTRY) => reg.isSuggestion(q);

/** Settles with `p`, or rejects once `ms` pass. */
function within<T>(p: Promise<T>, ms: number): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	return Promise.race([
		p,
		new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error("timed out")), ms))),
	]).finally(() => clearTimeout(timer));
}

type Ids = ReturnType<typeof ids>;

const start = (id: Ids): AskEvent => ({ type: "start", v: 2, id: id("m") });

const suggest = (id: Ids, reg: Registry): AskEvent => ({
	type: "suggest",
	id: id("s"),
	items: reg.suggestions.map((s) => ({ ...s, action: { type: "ask", prompt: s.label } })),
});

/** The first thing the terminal says. A model can write this nightly later. */
export async function* opening(reg: Registry = REGISTRY): AsyncGenerator<AskEvent> {
	const id = ids();
	yield start(id);
	yield { type: "heading", id: id("h"), runs: copy(reg).opening };
	yield { type: "text", id: id("t"), delta: OPENING_TEXT };
	yield suggest(id, reg);
	yield { type: "done" };
}

async function* closing(id: Ids, reg: Registry, text: string, heading?: HeadingRun[]): AsyncGenerator<AskEvent> {
	if (heading) yield { type: "heading", id: id("h"), runs: heading };
	yield { type: "text", id: id("t"), delta: text };
	yield suggest(id, reg);
	yield { type: "done" };
}

export async function* ask(question: string, load: Load, opts: AskOptions = {}): AsyncGenerator<AskEvent> {
	const reg = opts.registry ?? REGISTRY;
	// One line, without escapes or invisible characters, for the model and
	// for matching a suggestion.
	const q = cleanLine(question.slice(0, MAX_QUESTION), { collapse: true });
	const today = opts.today ?? new Date().toISOString().slice(0, 10);
	const id = ids();
	yield start(id);

	let step: ModelStep;
	const fixed = q ? reg.suggestion(q, today) : { id: "help", help: true as const };
	if (fixed && "help" in fixed) step = { kind: "help" };
	else if (fixed) step = { kind: "tools", calls: fixed.calls, write: async () => null };
	else if (!opts.model) return yield* closing(id, reg, opts.unavailable ?? NOT_ON);
	else {
		try {
			step = await within(opts.model(q, today), PICK_MS);
		} catch {
			return yield* closing(id, reg, NO_ANSWER);
		}
	}

	const words = copy(reg);
	if (step.kind === "help") return yield* closing(id, reg, words.helpText, words.help);
	// Every call is checked against its capability's input before it runs;
	// one that doesn't fit (an unknown tool, a bad month) is dropped.
	const calls = step.kind === "tools" ? step.calls.flatMap((c) => reg.call(c.name, c.input, today, c.id) ?? []) : [];
	if (step.kind === "none" || !calls.length) return yield* closing(id, reg, SHRUG, words.shrug);

	// Each outcome with the id of the tool line that ran it, for its widget.
	const ran: { tool: string; out: Awaited<ReturnType<Registry["run"]>> }[] = [];
	for (const call of calls) {
		const tool = { type: "tool", id: id("c"), name: call.name, args: reg.args(call, today) } as const;
		yield { ...tool, state: "running" };
		const out = await reg.run(call, { load, today });
		ran.push({ tool: tool.id, out });
		yield { ...tool, state: out.ok ? "done" : "error" };
	}
	const fallback = ran.map(({ out }) => out.text).join(" ");
	let text: string | null = null;
	try {
		text = await within(
			step.write(
				ran.map(({ out }) => out),
				fallback,
			),
			WRITE_MS,
		);
	} catch {
		text = null;
	}
	// A model's words are cleaned like any other text (the adapters clean
	// them before their number check, too): checkEvent cleans every event
	// again on its way out.
	yield { type: "text", id: id("t"), delta: text === null ? fallback : cleanText(text) };
	let stuck = false;
	for (const { tool, out } of ran) {
		if (!out.widget) continue;
		const widget = id("w");
		const { kind, v, data, text } = out.widget;
		yield { type: "widget", id: widget, tool, kind, v, status: "ready", data, text };
		if (out.sticker && !stuck) {
			stuck = true;
			yield { type: "doodle", id: id("d"), target: widget, sticker: out.sticker };
		}
	}
	yield { type: "done" };
}
