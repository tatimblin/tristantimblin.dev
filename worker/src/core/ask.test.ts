import { describe, expect, test } from "bun:test";
import { parseRides } from "../tools/biking";
import { ask, isSuggestion, opening, SUGGESTIONS, type Model, type Sources } from "./ask";
import type { AskEvent } from "./events";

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

describe("ask", () => {
	test("biking: tool line, text, widget, done", async () => {
		const ev = await all(ask("how far have you biked?", src(), TODAY));
		expect(ev.map((e) => e.type)).toEqual(["tool", "text", "widget", "done"]);
		expect(ev[1]).toEqual({
			type: "text",
			text: "I've ridden 552.3 miles on Bay Wheels bikes over 125 rides. In the last week I rode 12.3 miles.",
		});
		expect(ev[2]).toMatchObject({ widget: "biking", value: "552.3 mi", title: "bay wheels · lifetime" });
	});
	test("biking in a month", async () => {
		const ev = await all(ask("how much did you ride in november?", src(), TODAY));
		expect(ev[0]).toEqual({ type: "tool", name: "rides", args: { month: "2026-11" } });
		expect((ev[1] as { text: string }).text).toBe(
			"From November 1, 2026, when my log starts, to the end of November 2026 I rode 40.0 miles over 20 rides.",
		);
		expect(ev[2]).toMatchObject({ widget: "biking", title: "bay wheels · November 2026", value: "40.0 mi" });
		expect((ev[2] as { items?: unknown }).items).toBeUndefined();
	});
	test("a month before the log", async () => {
		const ev = await all(ask("rides in may 2024", src(), TODAY));
		expect((ev[1] as { text: string }).text).toStartWith("My ride log only starts on November 1, 2026, so I can't see May 2024.");
	});
	test("music, playing and not", async () => {
		const np = { playing: true, track: "New Slang", artists: "The Shins" };
		let ev = await all(ask("what are you listening to", src(np), TODAY));
		expect((ev[1] as { text: string }).text).toBe("Right now I'm listening to New Slang by The Shins.");
		expect(ev[2]).toMatchObject({ widget: "music", value: "New Slang", title: "spotify · now playing" });
		ev = await all(ask("what are you listening to", src({ ...np, playing: false }), TODAY));
		expect((ev[1] as { text: string }).text).toStartWith("Nothing's playing right now.");
		ev = await all(ask("what are you listening to", src(null), TODAY));
		expect(ev.map((e) => e.type)).toEqual(["tool", "text", "done"]);
	});
	test("a tool that throws still answers", async () => {
		const broken: Sources = { rides: () => { throw new Error("x"); }, nowPlaying: async () => null };
		const ev = await all(ask("how far have you biked", broken, TODAY));
		expect((ev[1] as { text: string }).text).toStartWith("My ride log is empty");
	});
	test("help and unknown questions offer suggestions", async () => {
		for (const q of ["help", "where should I eat?"]) {
			const ev = await all(ask(q, src(), TODAY));
			expect(ev.map((e) => e.type)).toEqual(["text", "suggest", "done"]);
		}
	});
	test("a model's tools and words replace the keywords and templates", async () => {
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
			const ev = await all(ask("how far have you biked", src(), { ...TODAY, model }));
			expect((ev[1] as { text: string }).text).toStartWith("I've ridden");
		}
	});
	test("a model reply with no tools", async () => {
		const ev = await all(ask("hi there", src(), { ...TODAY, model: async () => ({ kind: "reply", text: "Hi." }) }));
		expect(ev).toEqual([{ type: "text", text: "Hi." }, { type: "suggest", questions: SUGGESTIONS }, { type: "done" }]);
	});
	test("a model that throws or gives up falls back to keywords", async () => {
		for (const model of [async () => { throw new Error("x"); }, async () => null] as Model[]) {
			const ev = await all(ask("how far have you biked", src(), { ...TODAY, model }));
			expect(ev[0]).toMatchObject({ type: "tool", name: "rides" });
			expect((ev[1] as { text: string }).text).toStartWith("I've ridden");
		}
	});
	test("suggested questions never reach the model", async () => {
		let calls = 0;
		const model: Model = async () => {
			calls++;
			return { kind: "reply", text: "Hi." };
		};
		for (const q of [...SUGGESTIONS, "How far have you biked", "  HELP  "]) await all(ask(q, src(), { ...TODAY, model }));
		expect(calls).toBe(0);
		expect(isSuggestion("how far have you biked today?")).toBe(false);
	});
});

test("opening", async () => {
	const ev = await all(opening());
	expect(ev.map((e) => e.type)).toEqual(["text", "suggest", "done"]);
});
