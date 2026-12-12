import { describe, expect, test } from "bun:test";
import { ask, isSuggestion, NO_ANSWER, NOT_ON, opening, SUGGESTIONS, type Model } from "./ask";
import { memoryLoader, type Load } from "./source";
import type { NowPlaying } from "../tools/music";
import { checkEvent, headingText, type AskEvent, type HeadingEvent } from "./events";

const CSV = `date,rides,distance,duration
2026-11-01,100,500.0,200000
2026-11-30,120,540.0,214400
2026-12-11,125,552.3,218000
`;
const src = (np: NowPlaying | null = null): Load => memoryLoader(() => CSV, { live: { spotify: async () => np } });
/** Every event the core emits, each checked against the protocol (a bad
 *  one throws), with ids unique per stream except where the rules allow. */
const all = async (g: AsyncGenerator<AskEvent>) => {
	const out: AskEvent[] = [];
	for await (const e of g) out.push(checkEvent(e));
	expect(out[0]).toMatchObject({ type: "start", v: 2 });
	expect(out.at(-1)).toEqual({ type: "done" });
	const firstOfId = new Map<string, string>();
	for (const e of out) {
		if (!("id" in e) || !e.id || e.type === "error") continue;
		const seen = firstOfId.get(e.id);
		// Only a tool line comes twice: running, then done or error.
		if (seen) expect([seen, e.type]).toEqual(["tool", "tool"]);
		firstOfId.set(e.id, e.type);
	}
	return out;
};
/** The events a surface draws: without start and a tool's second state. */
const drawn = (ev: AskEvent[]) => ev.filter((e) => e.type !== "start" && !(e.type === "tool" && e.state !== "running"));
const textOf = (e: AskEvent | undefined) => (e?.type === "text" ? e.delta : undefined);
const linksOf = (h: HeadingEvent) => h.runs.filter((r) => r.action);
const TODAY = { today: "2026-12-12" };
/** A stand-in model that always picks these tools and leaves the words to
 *  the templates. */
const picks =
	(...calls: { name: string; input?: Record<string, unknown> }[]): Model =>
	async () => ({ kind: "tools", calls: calls.map((c) => ({ name: c.name, input: c.input ?? {} })), write: async () => null });
const withModel = (model: Model) => ({ ...TODAY, model });

const SUGGEST = {
	type: "suggest",
	id: "s1",
	items: [
		{ id: "bike.lifetime", label: "how far have you biked?", action: { type: "ask", prompt: "how far have you biked?" } },
		{ id: "music.now", label: "what are you listening to?", action: { type: "ask", prompt: "what are you listening to?" } },
		{ id: "bike.last_month", label: "how much did you ride last month?", action: { type: "ask", prompt: "how much did you ride last month?" } },
		{ id: "help", label: "help", action: { type: "ask", prompt: "help" } },
	],
};

describe("ask", () => {
	test("biking: start, tool running and done, text, widget, its wheel sticker, done", async () => {
		const ev = await all(ask("how far have you biked?", src(), TODAY));
		expect(ev.map((e) => e.type)).toEqual(["start", "tool", "tool", "text", "widget", "doodle", "done"]);
		expect(ev[0]).toEqual({ type: "start", v: 2, id: "m1" });
		expect(ev[1]).toEqual({ type: "tool", id: "c1", name: "rides", args: {}, state: "running" });
		expect(ev[2]).toEqual({ type: "tool", id: "c1", name: "rides", args: {}, state: "done" });
		expect(ev[3]).toEqual({
			type: "text",
			id: "t1",
			delta: "I've ridden 552.3 miles on Bay Wheels bikes over 125 rides. In the last 7 days I rode 12.3 miles.",
		});
		expect(ev[4]).toMatchObject({
			type: "widget",
			id: "w1",
			tool: "c1",
			kind: "stat",
			v: 1,
			status: "ready",
			data: { name: "biking", value: "552.3", unit: "mi", title: "bay wheels · lifetime" },
		});
		expect((ev[4] as { text: string }).text).toBe(
			"bay wheels · lifetime: 552.3 mi (12.3 mi in the last 7 days). rides: 125, average: 9.1 mph",
		);
		// The sticker names the widget it lands on.
		expect(ev[5]).toEqual({ type: "doodle", id: "d1", target: "w1", sticker: "wheel" });
	});
	test("the same question gets the same ids", async () => {
		const a = await all(ask("how far have you biked?", src(), TODAY));
		const b = await all(ask("how far have you biked?", src(), TODAY));
		expect(b).toEqual(a);
	});
	test("biking in a month", async () => {
		const ev = await all(ask("how much did you ride in november?", src(), withModel(picks({ name: "rides", input: { month: "2026-11" } }))));
		expect(ev[1]).toEqual({ type: "tool", id: "c1", name: "rides", args: { month: "2026-11" }, state: "running" });
		expect(textOf(ev[3])).toBe(
			"From November 1, 2026, when my log starts, to the end of November 2026 I rode 40.0 miles over 20 rides.",
		);
		expect(ev[4]).toMatchObject({
			kind: "stat",
			data: { name: "biking", title: "bay wheels · November 2026", value: "40.0", unit: "mi", items: [{ label: "rides", value: "20" }] },
		});
		// The month's rides only: the last 7 days belong to the lifetime view.
		expect((ev[4] as { data: { items?: unknown[] } }).data.items).toHaveLength(1);
	});
	test("a month before the log", async () => {
		const ev = await all(ask("rides in may", src(), withModel(picks({ name: "rides", input: { month: "2026-05" } }))));
		expect(textOf(ev[3])).toStartWith("My ride log only starts on November 1, 2026, so I can't see May 2026.");
	});
	test("music, playing and not", async () => {
		const np = { playing: true, track: "New Slang", artists: "The Shins", url: "https://open.spotify.com/track/x" };
		let ev = await all(ask("what are you listening to?", src(np), TODAY));
		expect(textOf(ev[3])).toBe("Right now I'm listening to New Slang by The Shins.");
		expect(ev[4]).toMatchObject({
			data: { name: "music", value: "New Slang", title: "spotify · now playing", href: "https://open.spotify.com/track/x" },
			text: "spotify · now playing: New Slang (The Shins)",
		});
		ev = await all(ask("what are you listening to?", src({ ...np, playing: false }), TODAY));
		expect(textOf(ev[3])).toStartWith("Nothing's playing right now.");
		ev = await all(ask("what are you listening to?", src(null), TODAY));
		expect(drawn(ev).map((e) => e.type)).toEqual(["tool", "text", "done"]);
	});
	test("a link that isn't https never reaches a widget", async () => {
		const ev = await all(ask("what are you listening to?", src({ playing: true, track: "x", artists: "", url: "https://" }), TODAY));
		expect((ev[4] as { data: { href?: string } }).data.href).toBeUndefined();
	});
	test("no sticker when no drawing fits or nothing was drawn", async () => {
		const np = { playing: true, track: "New Slang", artists: "The Shins" };
		const music = await all(ask("what are you listening to?", src(np), TODAY));
		expect(music.some((e) => e.type === "doodle")).toBe(false);
		const help = await all(ask("help", src(), TODAY));
		expect(help.some((e) => e.type === "doodle")).toBe(false);
	});
	test("a tool that throws ends in error and still answers", async () => {
		const broken = memoryLoader(() => { throw new Error("x"); }, { live: { spotify: async () => null } });
		const ev = await all(ask("how far have you biked", broken, TODAY));
		expect(ev[2]).toMatchObject({ type: "tool", id: "c1", state: "error" });
		expect(textOf(ev[3])).toStartWith("My ride log is empty");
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
			expect(ev.map((e) => e.type)).toEqual(["start", "heading", "text", "suggest", "done"]);
			expect(ev[1]).toMatchObject({ id: "h1" });
			expect(linksOf(ev[1] as HeadingEvent).map((l) => l.action)).toEqual([
				{ type: "ask", prompt: "how far have you biked?" },
				{ type: "ask", prompt: "what are you listening to?" },
			]);
			expect(ev[3]).toEqual(SUGGEST);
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
		expect(ev).toEqual([{ type: "start", v: 2, id: "m1" }, { type: "text", id: "t1", delta: NOT_ON }, SUGGEST, { type: "done" }]);
		const slow = await all(ask("hi", src(), { ...TODAY, unavailable: "Slow down." }));
		expect(slow[1]).toEqual({ type: "text", id: "t1", delta: "Slow down." });
	});
	test("a model's tools and words replace the templates", async () => {
		const model: Model = async () => ({
			kind: "tools",
			calls: [{ name: "rides", input: { month: "2026-11" } }],
			write: async () => "Plenty.",
		});
		const ev = await all(ask("did you get out much?", src(), { ...TODAY, model }));
		expect(ev[1]).toMatchObject({ type: "tool", name: "rides", args: { month: "2026-11" } });
		expect(ev[3]).toEqual({ type: "text", id: "t1", delta: "Plenty." });
		expect(ev[4]).toMatchObject({ data: { name: "biking", title: "bay wheels · November 2026" } });
	});
	test("two tools: each widget names its tool line, and the sticker its widget", async () => {
		const np = { playing: true, track: "New Slang", artists: "The Shins" };
		const ev = await all(ask("music and miles?", src(np), withModel(picks({ name: "now_playing" }, { name: "rides" }))));
		const widgets = ev.filter((e) => e.type === "widget");
		expect(widgets.map((w) => [w.id, w.tool])).toEqual([["w1", "c1"], ["w2", "c2"]]);
		expect(ev.find((e) => e.type === "doodle")).toEqual({ type: "doodle", id: "d1", target: "w2", sticker: "wheel" });
	});
	test("a write that returns null or throws keeps the templates", async () => {
		for (const write of [async () => null, async () => { throw new Error("x"); }]) {
			const model: Model = async () => ({ kind: "tools", calls: [{ name: "rides", input: {} }], write });
			const ev = await all(ask("did you ride much?", src(), { ...TODAY, model }));
			expect(textOf(ev[3])).toStartWith("I've ridden");
		}
	});
	test("a model that throws says so, and never guesses from keywords", async () => {
		const model: Model = async () => {
			throw new Error("x");
		};
		const ev = await all(ask("how far have you biked lately", src(), { ...TODAY, model }));
		expect(ev).toEqual([{ type: "start", v: 2, id: "m1" }, { type: "text", id: "t1", delta: NO_ANSWER }, SUGGEST, { type: "done" }]);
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
	expect(ev.map((e) => e.type)).toEqual(["start", "heading", "text", "suggest", "done"]);
	expect(ev[3]).toEqual(SUGGEST);
	// Each clickable phrase asks a question the core answers with its widget.
	const links = linksOf(ev[1] as HeadingEvent);
	expect(links.map((l) => l.text)).toEqual(["his bike rides", "what he's listening to"]);
	for (const l of links) {
		const prompt = l.action?.type === "ask" ? l.action.prompt : "";
		const answer = await all(ask(prompt, src({ playing: true, track: "New Slang", artists: "The Shins" }), TODAY));
		expect(answer.some((e) => e.type === "widget")).toBe(true);
	}
});

test("a heading's text reads as one line without its links' markup", () => {
	expect(headingText({ runs: [{ text: "a " }, { text: "b", action: { type: "ask", prompt: "c" } }, { text: "." }] })).toBe("a b.");
});
