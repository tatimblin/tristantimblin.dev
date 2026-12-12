// The core: a question in, a stream of events out. Every surface calls this
// one function: the /ask Worker (src/index.ts), the website's terminal when
// no Worker is set (src/pages/chat.astro), and later an SSH server.
// Tools read data through `Sources`, so each surface supplies its own way to
// reach the bike log and the Spotify feed.

import { rides, type RideRow } from "../tools/biking";
import type { NowPlaying } from "../tools/music";
import type { AskEvent, HeadingEvent, ToolName } from "./events";
import { keywordRoute, type Route, type ToolCall } from "./route";
import { toolText, toolWidget, type ToolResult } from "./write";

export interface Sources {
	rides: () => RideRow[] | Promise<RideRow[]>;
	nowPlaying: () => Promise<NowPlaying | null>;
}

/** What a model does with a question: call tools and then write about their
 *  results, or reply straight away. `write` returning null keeps the
 *  templates' words. */
export type ModelStep =
	| { kind: "tools"; calls: ToolCall[]; write: (results: ToolResult[], fallback: string) => Promise<string | null> }
	| { kind: "reply"; text: string };

/** A model that picks the tools and writes the reply: Workers AI
 *  (src/ai/workers-ai.ts, the default) or Claude (src/ai/claude.ts).
 *  Null, or a throw, sends the question to keyword routing. */
export type Model = (question: string, today: string) => Promise<ModelStep | null>;

export interface AskOptions {
	/** "YYYY-MM-DD": what "last month" and a bare month name are relative to. */
	today?: string;
	model?: Model;
}

export const SUGGESTIONS = [
	"how far have you biked?",
	"what are you listening to?",
	"how much did you ride last month?",
	"help",
];

export const MAX_QUESTION = 200;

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
const KNOWS: HeadingEvent["parts"] = [
	{ text: "his bike rides", ask: "how far have you biked?" },
	" and ",
	{ text: "what he's listening to", ask: "what are you listening to?" },
	".",
];

/** The opening line: each capability is a phrase to click. */
const OPENING: HeadingEvent = {
	type: "heading",
	parts: ["Hi, I'm an uploaded copy of Tristan. So far I know two things about him: ", ...KNOWS],
};

const OPENING_TEXT = "Click either, or ask me something below.";

const HELP_HEADING: HeadingEvent = {
	type: "heading",
	parts: ["I'm an uploaded copy of Tristan, and so far I know ", ...KNOWS],
};

const HELP =
	"Ask about my Bay Wheels rides, all time or a month like November, or what I'm playing on Spotify. More of me is still uploading.";

const SHRUG_HEADING: HeadingEvent = {
	type: "heading",
	parts: ["I don't know about that yet. So far I only know ", ...KNOWS],
};

const SHRUG = "More of me is still uploading.";

const normal = (q: string) => q.trim().toLowerCase().replace(/[?.!\s]+$/, "");

/** True for a question the terminal suggests. These skip the model, so
 *  clicking a suggestion never costs anything. */
export const isSuggestion = (q: string) => SUGGESTIONS.some((s) => normal(s) === normal(q));

/** The first thing the terminal says. A model can write this nightly later. */
export async function* opening(): AsyncGenerator<AskEvent> {
	yield OPENING;
	yield { type: "text", text: OPENING_TEXT };
	yield { type: "suggest", questions: SUGGESTIONS };
	yield { type: "done" };
}

async function run(name: ToolName, args: Record<string, string>, src: Sources): Promise<ToolResult> {
	if (name === "rides") return { name, result: rides(await src.rides(), args.month ? { month: args.month } : {}) };
	return { name, result: await src.nowPlaying() };
}

export async function* ask(question: string, src: Sources, opts: AskOptions = {}): AsyncGenerator<AskEvent> {
	const q = question.slice(0, MAX_QUESTION);
	const today = opts.today ?? new Date().toISOString().slice(0, 10);
	let step: ModelStep | null = null;
	if (opts.model && q.trim() && !isSuggestion(q)) {
		try {
			step = await opts.model(q, today);
		} catch {
			step = null;
		}
	}
	if (step?.kind === "reply") {
		yield { type: "text", text: step.text };
		yield { type: "suggest", questions: SUGGESTIONS };
		yield { type: "done" };
		return;
	}
	const route: Route = step?.kind === "tools" && step.calls.length ? { kind: "tools", calls: step.calls } : keywordRoute(q, today);
	const write = step?.kind === "tools" && step.calls.length ? step.write : undefined;
	if (route.kind === "help") {
		yield HELP_HEADING;
		yield { type: "text", text: HELP };
		yield { type: "suggest", questions: SUGGESTIONS };
		yield { type: "done" };
		return;
	}
	if (route.kind === "none") {
		yield SHRUG_HEADING;
		yield { type: "text", text: SHRUG };
		yield { type: "suggest", questions: SUGGESTIONS };
		yield { type: "done" };
		return;
	}
	const results: ToolResult[] = [];
	for (const call of route.calls) {
		yield { type: "tool", name: call.name, args: call.args };
		try {
			results.push(await run(call.name, call.args, src));
		} catch {
			results.push({ name: call.name, result: null } as ToolResult);
		}
	}
	const fallback = results.map(toolText).join(" ");
	let text: string | null = null;
	if (write) {
		try {
			text = await write(results, fallback);
		} catch {
			text = null;
		}
	}
	yield { type: "text", text: text ?? fallback };
	let stuck = false;
	for (const r of results) {
		const w = toolWidget(r);
		if (!w) continue;
		yield w;
		const sticker = STICKERS[r.name];
		if (sticker && !stuck) {
			stuck = true;
			yield { type: "doodle", name: sticker };
		}
	}
	yield { type: "done" };
}
