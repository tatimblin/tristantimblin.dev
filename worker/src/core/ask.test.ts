import { describe, expect, test } from "bun:test";
import { parseRides } from "../tools/biking";
import { ask, isSuggestion, NO_ANSWER, NOT_ON, opening, SUGGESTIONS, type Model, type Sources } from "./ask";
import { headingText, type AskEvent, type HeadingEvent } from "./events";

const CSV = `date,rides,distance,duration
2026-11-01,100,500.0,200000
2026-11-30,120,540.0,214400
2026-12-11,125,552.3,218000
`;
const src = (np: Awaited<ReturnType<Sources["nowPlaying"]>> = null): Sources => ({
	rides: () => parseRides(CSV),
	nowPlaying: async () => np,
});
const all = async (g: AsyncGenerator<AskEvent>) => {
	const out: AskEvent[] = [];
	for await (const e of g) out.push(e);
	return out;
};
const TODAY = { today: "2026-12-12" };
/** A stand-in model that always picks these tools and leaves the words to
 *  the templates. */
const picks =
	(...calls: { name: "rides" | "now_playing"; args?: Record<string, string> }[]): Model =>
	async () => ({ kind: "tools", calls: calls.map((c) => ({ name: c.name, args: c.args ?? {} })), write: async () => null });
const withModel = (model: Model) => ({ ...TODAY, model });

describe("ask", () => {
	test("biking: tool line, text, widget, its wheel sticker, done", async () => {
		const ev = await all(ask("how far have you biked?", src(), TODAY));
		expect(ev.map((e) => e.type)).toEqual(["tool", "text", "widget", "doodle", "done"]);
		expect(ev[3]).toEqual({ type: "doodle", name: "wheel" });
		expect(ev[1]).toEqual({
			type: "text",
			text: "I've ridden 552.3 miles on Bay Wheels bikes over 125 rides. In the last week I rode 12.3 miles.",
		});
		expect(ev[2]).toMatchObject({ widget: "biking", value: "552.3 mi", title: "bay wheels · lifetime" });
	});
	test("biking in a month", async () => {
		const ev = await all(ask("how much did you ride in november?", src(), withModel(picks({ name: "rides", args: { month: "2026-11" } }))));
		expect(ev[0]).toEqual({ type: "tool", name: "rides", args: { month: "2026-11" } });
		expect((ev[1] as { text: string }).text).toBe(
			"From November 1, 2026, when my log starts, to the end of November 2026 I rode 40.0 miles over 20 rides.",
		);
		expect(ev[2]).toMatchObject({ widget: "biking", title: "bay wheels · November 2026", value: "40.0 mi" });
		expect((ev[2] as { items?: unknown }).items).toBeUndefined();
	});
	test("a month before the log", async () => {
		const ev = await all(ask("rides in may 2024", src(), withModel(picks({ name: "rides", args: { month: "2024-05" } }))));
		expect((ev[1] as { text: string }).text).toStartWith("My ride log only starts on November 1, 2026, so I can't see May 2024.");
	});
	test("music, playing and not", async () => {
		const np = { playing: true, track: "New Slang", artists: "The Shins" };
		let ev = await all(ask("what are you listening to?", src(np), TODAY));
		expect((ev[1] as { text: string }).text).toBe("Right now I'm listening to New Slang by The Shins.");
		expect(ev[2]).toMatchObject({ widget: "music", value: "New Slang", title: "spotify · now playing" });
		ev = await all(ask("what are you listening to?", src({ ...np, playing: false }), TODAY));
		expect((ev[1] as { text: string }).text).toStartWith("Nothing's playing right now.");
		ev = await all(ask("what are you listening to?", src(null), TODAY));
		expect(ev.map((e) => e.type)).toEqual(["tool", "text", "done"]);
	});
	test("no sticker when no drawing fits or nothing was drawn", async () => {
		const np = { playing: true, track: "New Slang", artists: "The Shins" };
		const music = await all(ask("what are you listening to?", src(np), TODAY));
		expect(music.some((e) => e.type === "doodle")).toBe(false);
		const help = await all(ask("help", src(), TODAY));
		expect(help.some((e) => e.type === "doodle")).toBe(false);
	});
	test("a tool that throws still answers", async () => {
		const broken: Sources = { rides: () => { throw new Error("x"); }, nowPlaying: async () => null };
		const ev = await all(ask("how far have you biked", broken, TODAY));
		expect((ev[1] as { text: string }).text).toStartWith("My ride log is empty");
	});
	test("help, and a model's help or shrug, open with a heading linking what I know", async () => {
		const cases: [string, Model | undefined][] = [
			["help", undefined],
			["", undefined],
			["who are you?", async () => ({ kind: "help" })],
			["where should I eat?", async () => ({ kind: "none" })],
			["where should I eat?", async () => ({ kind: "tools", calls: [], write: async () => null })],
		];
		for (const [q, model] of cases) {
			const ev = await all(ask(q, src(), { ...TODAY, model }));
			expect(ev.map((e) => e.type)).toEqual(["heading", "text", "suggest", "done"]);
			const links = (ev[0] as HeadingEvent).parts.filter((p) => typeof p !== "string");
			expect(links.map((l) => l.ask)).toEqual(["how far have you biked?", "what are you listening to?"]);
		}
	});
	test("an answer with a widget has no heading: one breakout per answer", async () => {
		for (const q of SUGGESTIONS.slice(0, 3)) {
			const ev = await all(ask(q, src({ playing: true, track: "New Slang", artists: "The Shins" }), TODAY));
			expect(ev.some((e) => e.type === "widget")).toBe(true);
			expect(ev.some((e) => e.type === "heading")).toBe(false);
		}
	});
	test("a typed question with no model says the AI isn't on, and never guesses", async () => {
		const ev = await all(ask("how much did you ride in november?", src(), TODAY));
		expect(ev).toEqual([{ type: "text", text: NOT_ON }, { type: "suggest", questions: SUGGESTIONS }, { type: "done" }]);
		const slow = await all(ask("hi", src(), { ...TODAY, unavailable: "Slow down." }));
		expect(slow[0]).toEqual({ type: "text", text: "Slow down." });
	});
	test("a model's tools and words replace the templates", async () => {
		const model: Model = async () => ({
			kind: "tools",
			calls: [{ name: "rides", args: { month: "2026-11" } }],
			write: async () => "Plenty.",
		});
		const ev = await all(ask("did you get out much?", src(), { ...TODAY, model }));
		expect(ev[0]).toEqual({ type: "tool", name: "rides", args: { month: "2026-11" } });
		expect(ev[1]).toEqual({ type: "text", text: "Plenty." });
		expect(ev[2]).toMatchObject({ widget: "biking", title: "bay wheels · November 2026" });
	});
	test("a write that returns null or throws keeps the templates", async () => {
		for (const write of [async () => null, async () => { throw new Error("x"); }]) {
			const model: Model = async () => ({ kind: "tools", calls: [{ name: "rides", args: {} }], write });
			const ev = await all(ask("did you ride much?", src(), { ...TODAY, model }));
			expect((ev[1] as { text: string }).text).toStartWith("I've ridden");
		}
	});
	test("a model that throws says so, and never guesses from keywords", async () => {
		const model: Model = async () => {
			throw new Error("x");
		};
		const ev = await all(ask("how far have you biked lately", src(), { ...TODAY, model }));
		expect(ev).toEqual([{ type: "text", text: NO_ANSWER }, { type: "suggest", questions: SUGGESTIONS }, { type: "done" }]);
	});
	test("suggested questions never reach the model", async () => {
		let calls = 0;
		const model: Model = async () => {
			calls++;
			return { kind: "none" };
		};
		for (const q of [...SUGGESTIONS, "How far have you biked", "  HELP  "]) await all(ask(q, src(), { ...TODAY, model }));
		expect(calls).toBe(0);
		expect(isSuggestion("how far have you biked today?")).toBe(false);
	});
});

test("opening", async () => {
	const ev = await all(opening());
	expect(ev.map((e) => e.type)).toEqual(["heading", "text", "suggest", "done"]);
	// Each clickable phrase asks a question the core answers with its widget.
	const links = (ev[0] as HeadingEvent).parts.filter((p) => typeof p !== "string");
	expect(links.map((l) => l.text)).toEqual(["his bike rides", "what he's listening to"]);
	for (const l of links) {
		const answer = await all(ask(l.ask, src({ playing: true, track: "New Slang", artists: "The Shins" }), TODAY));
		expect(answer.some((e) => e.type === "widget")).toBe(true);
	}
});

test("a heading's text reads as one line without its links' markup", () => {
	expect(headingText({ type: "heading", parts: ["a ", { text: "b", ask: "c" }, "."] })).toBe("a b.");
});
