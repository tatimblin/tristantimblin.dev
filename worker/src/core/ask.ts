// The core: a question in, a stream of events out. Every surface calls this
// one function: the /ask Worker (src/handler.ts), the website's terminal when
// no Worker is set (src/terminal/client.ts), and later an SSH server.
// Tools read data through `Sources`, so each surface supplies its own way to
// reach the bike log and the Spotify feed.
//
// A typed question is answered by a model, and only by a model: it picks the
// tools (or says the question is about what I can do, or about something I
// don't know yet), then writes a line from what the tools returned. The
// suggested questions skip the model and run fixed tools, so clicking one
// costs nothing and works even with the model off.

import { rides, type RideRow } from "../tools/biking";
import type { NowPlaying } from "../tools/music";
import { boxText, ids, type AskEvent, type HeadingRun } from "./events";
import { toolBox, toolText, type ToolResult } from "./write";

export type ToolName = "rides" | "now_playing";

/** One tool to run, as the model (or a suggestion) picked it. */
export interface ToolCall {
	name: ToolName;
	args: Record<string, string>;
}

export interface Sources {
	rides: () => RideRow[] | Promise<RideRow[]>;
	nowPlaying: () => Promise<NowPlaying | null>;
}

/** What a model makes of a question: tools to run and then a line to write
 *  about their results (`write` returning null keeps the templates' words),
 *  "help" for questions about what I can do, or "none" for anything else. */
export type ModelStep =
	| { kind: "tools"; calls: ToolCall[]; write: (results: ToolResult[], fallback: string) => Promise<string | null> }
	| { kind: "help" }
	| { kind: "none" };

/** A model that reads the question and picks the step: Workers AI
 *  (src/ai/workers-ai.ts, the default) or Claude (src/ai/claude.ts). It
 *  throws when it can't answer, and the visitor is told so. */
export type Model = (question: string, today: string) => Promise<ModelStep>;

export interface AskOptions {
	/** "YYYY-MM-DD": what "last month" is relative to. */
	today?: string;
	/** Answers typed questions. Without one, they get `unavailable`. */
	model?: Model;
	/** What a typed question gets when there's no model to answer it. */
	unavailable?: string;
}

/** The questions offered under every answer. Each id is stable, for the
 *  capability registry to take over. */
const SUGGESTED = [
	{ id: "bike.lifetime", label: "how far have you biked?" },
	{ id: "music.now", label: "what are you listening to?" },
	{ id: "bike.last_month", label: "how much did you ride last month?" },
	{ id: "help", label: "help" },
];

export const SUGGESTIONS = SUGGESTED.map((s) => s.label);

export const MAX_QUESTION = 200;

/** How long the model gets to pick a step, and then to write. Past either,
 *  the visitor gets the "couldn't answer" line or the template's words. */
export const PICK_MS = 8000;
export const WRITE_MS = 8000;

export const NOT_ON = "Typed questions need the AI, and it isn't switched on yet. Try one of the suggestions.";
export const NO_ANSWER = "I couldn't come up with an answer just now. Try again in a moment, or pick a suggestion.";

// STICKERS. One of Tristan's drawings gets slapped on a widget only when it
// is plainly about the same thing, like the bike wheel on a ride count. At
// most one per answer, and none when no drawing fits: music has none yet.
const STICKERS: Partial<Record<ToolName, string>> = { rides: "wheel" };

// WHEN A HEADING SHOWS. By how much the thing matters to Tristan, not by
// how much there is to say. A heading is for who he is: the opening, "who
// are you", and later where he's worked, what he's building, what he's
// written, with the places or projects as links and the detail as body text
// (a bulleted list is fine) under it. Everyday data (bike stats, what's
// playing) never gets one: no "My bike stats are" above a widget. So at most
// one heading per answer, never on an answer with a widget, and always with
// body text under it. The "I don't know about that yet" answer gets one too,
// so a dead end links to what I do know.

/** The two things I know, as links that ask about each. */
const asks = (text: string, prompt: string): HeadingRun => ({ text, action: { type: "ask", prompt } });
const KNOWS: HeadingRun[] = [
	asks("his bike rides", "how far have you biked?"),
	{ text: " and " },
	asks("what he's listening to", "what are you listening to?"),
	{ text: "." },
];

/** The opening line: each capability is a phrase to click. */
const OPENING: HeadingRun[] = [{ text: "Hi, I'm an uploaded copy of Tristan. So far I know two things about him: " }, ...KNOWS];

const OPENING_TEXT = "Click either, or ask me something below.";

const HELP_HEADING: HeadingRun[] = [{ text: "I'm an uploaded copy of Tristan, and so far I know " }, ...KNOWS];

const HELP =
	"Ask about my Bay Wheels rides, all time or a month like November, or what I'm playing on Spotify. More of me is still uploading.";

const SHRUG_HEADING: HeadingRun[] = [{ text: "I don't know about that yet. So far I only know " }, ...KNOWS];

const SHRUG = "More of me is still uploading.";

const normal = (q: string) => q.trim().toLowerCase().replace(/[?.!\s]+$/, "");

/** "2026-12-12" → "2026-11". */
const lastMonth = (today: string) => {
	const [y, m] = today.split("-").map(Number) as [number, number];
	return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
};

/** The fixed step for each suggested question, or null for anything else. */
export function suggestionStep(q: string, today: string): ToolCall[] | "help" | null {
	switch (normal(q)) {
		case normal(SUGGESTIONS[0]!):
			return [{ name: "rides", args: {} }];
		case normal(SUGGESTIONS[1]!):
			return [{ name: "now_playing", args: {} }];
		case normal(SUGGESTIONS[2]!):
			return [{ name: "rides", args: { month: lastMonth(today) } }];
		case normal(SUGGESTIONS[3]!):
			return "help";
		default:
			return null;
	}
}

/** True for a question the terminal suggests: it never reaches the model. */
export const isSuggestion = (q: string) => suggestionStep(q, "2000-01-01") !== null;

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

const suggest = (id: Ids): AskEvent => ({
	type: "suggest",
	id: id("s"),
	items: SUGGESTED.map((s) => ({ ...s, action: { type: "ask", prompt: s.label } })),
});

/** The first thing the terminal says. A model can write this nightly later. */
export async function* opening(): AsyncGenerator<AskEvent> {
	const id = ids();
	yield start(id);
	yield { type: "heading", id: id("h"), runs: OPENING };
	yield { type: "text", id: id("t"), delta: OPENING_TEXT };
	yield suggest(id);
	yield { type: "done" };
}

async function run(call: ToolCall, src: Sources): Promise<ToolResult> {
	if (call.name === "rides")
		return { name: "rides", result: rides(await src.rides(), call.args.month ? { month: call.args.month } : {}) };
	return { name: "now_playing", result: await src.nowPlaying() };
}

async function* closing(id: Ids, text: string, heading?: HeadingRun[]): AsyncGenerator<AskEvent> {
	if (heading) yield { type: "heading", id: id("h"), runs: heading };
	yield { type: "text", id: id("t"), delta: text };
	yield suggest(id);
	yield { type: "done" };
}

export async function* ask(question: string, src: Sources, opts: AskOptions = {}): AsyncGenerator<AskEvent> {
	const q = question.slice(0, MAX_QUESTION).trim();
	const today = opts.today ?? new Date().toISOString().slice(0, 10);
	const id = ids();
	yield start(id);

	let step: ModelStep;
	const fixed = q ? suggestionStep(q, today) : "help";
	if (fixed === "help") step = { kind: "help" };
	else if (fixed) step = { kind: "tools", calls: fixed, write: async () => null };
	else if (!opts.model) return yield* closing(id, opts.unavailable ?? NOT_ON);
	else {
		try {
			step = await within(opts.model(q, today), PICK_MS);
		} catch {
			return yield* closing(id, NO_ANSWER);
		}
	}

	if (step.kind === "help") return yield* closing(id, HELP, HELP_HEADING);
	if (step.kind === "none" || !step.calls.length) return yield* closing(id, SHRUG, SHRUG_HEADING);

	// Each result with the id of the tool line that ran it, for its widget.
	const results: { call: string; r: ToolResult }[] = [];
	for (const call of step.calls) {
		const tool = { type: "tool", id: id("c"), name: call.name, args: call.args } as const;
		yield { ...tool, state: "running" };
		try {
			results.push({ call: tool.id, r: await run(call, src) });
			yield { ...tool, state: "done" };
		} catch {
			results.push({ call: tool.id, r: { name: call.name, result: null } as ToolResult });
			yield { ...tool, state: "error" };
		}
	}
	const fallback = results.map(({ r }) => toolText(r)).join(" ");
	let text: string | null = null;
	try {
		text = await within(
			step.write(
				results.map(({ r }) => r),
				fallback,
			),
			WRITE_MS,
		);
	} catch {
		text = null;
	}
	yield { type: "text", id: id("t"), delta: text ?? fallback };
	let stuck = false;
	for (const { call, r } of results) {
		const data = toolBox(r);
		if (!data) continue;
		const widget = id("w");
		yield { type: "widget", id: widget, tool: call, kind: "box", v: 1, status: "ready", data, text: boxText(data) };
		const sticker = STICKERS[r.name];
		if (sticker && !stuck) {
			stuck = true;
			yield { type: "doodle", id: id("d"), target: widget, sticker };
		}
	}
	yield { type: "done" };
}
