// CHAT_SHOW on: the tools offer blocks, and the model's show overrides the
// default cards (core/offers.ts) inside the loop (converse.ts).

import { readFileSync } from "node:fs";
import { describe, expect, test } from "bun:test";
import { ask } from "../core/ask";
import { blocks } from "@whois/chat-protocol/blocks";
import { checkEvent, type AskEvent } from "@whois/chat-protocol/events";
import { memoryLoader, type Load } from "../core/source";
import { REGISTRY } from "../capabilities";
import { card } from "@whois/chat-protocol/cards/card";
import { defineCapability, defineRegistry } from "../core/capability";
import { z } from "zod";
import { claudeModel } from "./converse";
import { request, system, tools } from "./claude";
import { historyMessages } from "./history";
import type { Transcript } from "@whois/chat-protocol/transcript";
import { fakeStream, text, use, type Step } from "../../test-support/fake-stream";
import { rideStub, stubLive } from "../../test-support/data-stub";
import { compact } from "../session/core";
import { turnRecord } from "../core/transcript";
import { dataStub } from "../../test-support/data-stub";

const TODAY = "2026-12-12";
const CSV = readFileSync(new URL("../../../src/data/bike-stats.csv", import.meta.url), "utf8");
const load: Load = memoryLoader(() => "", { live: stubLive(), rpc: rideStub(CSV) });
const RIDES = { source: "rides", metric: "miles", by: "total", period: "all_time" };
const MUSIC = { source: "music" };

async function turn(q: string, steps: Step[], o: { show?: boolean; history?: Transcript } = {}) {
	const fake = fakeStream(...steps);
	const lines: string[] = [];
	const ev: AskEvent[] = [];
	let kept: Transcript[number] | null = null;
	const model = claudeModel(fake.stream, (l) => lines.push(l), { show: o.show ?? true });
	for await (const e of ask(q, load, { today: TODAY, history: o.history ?? [], model, onTurn: (t) => ((kept = t), []) })) ev.push(checkEvent(e));
	const reply = lines.map((l) => JSON.parse(l)).find((l) => l.event === "claude_reply");
	return { ev, fake, reply, kept: kept as Transcript[number] | null };
}
const cards = (ev: AskEvent[]) => ev.filter((e) => e.type === "widget" || e.type === "remove").map((e) => (e.type === "widget" ? `${e.id} ${(e.data as { title: string }).title}` : `remove ${e.id}`));
const words = (ev: AskEvent[]) => ev.flatMap((e) => (e.type === "text" ? [e.delta] : [])).join("");
/** A tool result's content as the model read it, by its tool_use id. */
const resultOf = (fake: ReturnType<typeof fakeStream>, step: number, id: string) => {
	const m = fake.sent[step]!.messages.at(-1)!.content as { tool_use_id: string; content: string }[];
	return JSON.parse(m.find((r) => r.tool_use_id === id)!.content) as { blocks?: { id: string; type: string; label: string; default?: true }[] };
};

describe("CHAT_SHOW on: the request", () => {
	test("show is a strict tool with one required string array, sorted in; the prompt's rules change; off, neither does", () => {
		const on = tools(TODAY, REGISTRY, true);
		expect(on.map((t) => t.name)).toEqual([...tools(TODAY).map((t) => t.name), "show"].sort());
		const s = on.find((t) => t.name === "show")!;
		expect(s.strict).toBe(true);
		expect(s.input_schema).toEqual({ type: "object", properties: { ids: { type: "array", items: { type: "string" }, description: expect.any(String) } }, required: ["ids"], additionalProperties: false });
		expect(system(REGISTRY, true)).toContain("a question about several things may combine up to two blocks");
		expect(system(REGISTRY, true)).toContain("call nothing after it");
		expect(system(REGISTRY, true)).toContain("Never talk about the card");
		expect(system(REGISTRY, true)).not.toContain("keep it to one thing");
		expect(JSON.stringify(request(TODAY, REGISTRY, undefined, false))).toBe(JSON.stringify(request(TODAY)));
	});
});

describe("CHAT_SHOW on: offers", () => {
	test("a result lists its blocks, the default marked; history keeps it without them", async () => {
		const { fake, kept } = await turn("how far?", [{ content: [use("stats", RIDES, "toolu_1")] }, { content: [text("A long way.")] }]);
		expect(resultOf(fake, 1, "toolu_1").blocks).toEqual([
			{ id: "rides.total", type: "figure", label: "miles, lifetime", default: true },
			{ id: "rides.week", type: "rows", label: "last 7 days, day by day" },
			{ id: "rides.months", type: "figure+chart", label: expect.stringMatching(/^[\d,]+\.\d mi this year(?: \(not exact\))?, by month$/) },
		]);
		expect(kept!.rounds[0]!.results[0]!.content).not.toContain("blocks");
		expect(historyMessages([kept!]).flatMap((m) => (Array.isArray(m.content) ? m.content : [])).some((b) => JSON.stringify(b).includes("rides.total"))).toBe(false);
	});
	test("a tool run twice: .2 on the second's ids", async () => {
		const { fake } = await turn("october vs november?", [
			{ content: [use("stats", { ...RIDES, period: null, month: "2026-10" }, "toolu_1"), use("stats", { ...RIDES, period: null, month: "2026-11" }, "toolu_2")] },
			{ content: [text("Close.")] },
		]);
		expect(resultOf(fake, 1, "toolu_2").blocks!.map((b) => b.id)).toEqual(["rides.month.2", "rides.week.2", "rides.months.2"]);
	});
	test("the caps on a fan-out: two from one source, three across sources; the rest offered, not drawn", async () => {
		const calls = [use("stats", RIDES, "toolu_1"), use("now", MUSIC, "toolu_2"), use("stats", { source: "code", metric: "contributions", by: "total" }, "toolu_3"), use("list", { source: "movies", sort: "newest" }, "toolu_4")];
		const { ev, fake } = await turn("how was your week?", [{ content: calls }, { content: [] }]);
		expect(ev.filter((e) => e.type === "widget")).toHaveLength(3);
		expect(resultOf(fake, 1, "toolu_4").blocks!.every((b) => !b.default)).toBe(true);
	});
	test("grounding reads the offers: a figure only an offered block holds passes this turn, and only with show on", async () => {
		const fig = (display: string) => card.make({ title: "thing", parts: [{ type: "figure", source: "thing", display }] });
		const thing = defineCapability({
			name: "thing",
			topic: "a thing",
			tree: { name: "thing", emoji: "•", brief: "b" },
			description: "d",
			input: z.object({}).strict(),
			trust: "own",
			sources: [],
			run: () => 1,
			toModel: () => 1,
			facts: () => [],
			toText: () => "A thing.",
			toWidget: () => fig("5"),
			offers: () => ({ key: "a", label: "a", others: [{ key: "b", label: "b", widget: fig("42") }] }),
			suggestions: [{ id: "thing.x", label: "thing?", input: {} }],
		});
		const registry = defineRegistry([thing]);
		const said = async (show: boolean) => {
			const fake = fakeStream({ content: [use("thing", {}, "toolu_1")] }, { content: [text("It came to 42.")] });
			const ev: AskEvent[] = [];
			for await (const e of ask("q", load, { today: TODAY, registry, model: claudeModel(fake.stream, () => {}, { show }) })) ev.push(e);
			return words(ev);
		};
		expect([await said(true), await said(false)]).toEqual(["It came to 42.", "A thing."]);
	});
});

describe("CHAT_SHOW on: show", () => {
	test("in the same reply as the words: they stand, the default is swapped in place, and the turn ends with no more requests", async () => {
		const { ev, fake, kept, reply } = await turn("how was your riding this week?", [
			{ content: [use("stats", RIDES, "toolu_1")] },
			{ content: [text("A steady week."), use("show", { ids: ["rides.week"] }, "toolu_2")] },
		]);
		expect(fake.sent).toHaveLength(2);
		expect(words(ev)).toBe("A steady week.");
		expect(cards(ev)).toEqual(["w1 bay wheels · lifetime", "w1 bay wheels · last 7 days"]);
		expect(kept!.rounds.at(-1)).toEqual({ calls: [{ name: "show", input: { ids: ["rides.week"] } }], results: [{ content: "Shown: rides.week (rows, last 7 days, day by day)" }] });
		expect(reply).toMatchObject({ used: "model", rounds: 1 });
	});
	test("across tools: the other default removed, then one card in the first default's place; the reducer and the replay agree", async () => {
		const { ev } = await turn("gym or bike?", [{ content: [use("stats", RIDES, "toolu_1"), use("now", MUSIC, "toolu_2")] }, { content: [use("show", { ids: ["music.now", "rides.total"] }, "toolu_3")] }]);
		expect(cards(ev)).toEqual(["w1 bay wheels · lifetime", "w2 spotify · now playing", "remove w2", "w1 spotify + bay wheels"]);
		const b = blocks();
		for (const e of ev) b.apply(e);
		expect([b.get("w1")?.type, b.get("w2")]).toEqual(["widget", undefined]);
		expect(compact([], ev).filter((e) => e.type === "widget")).toHaveLength(1);
	});
	test("before any words (production, 2026-12-22): the card swaps, then the model is asked for its sentence, which grounds on the offer's figure", async () => {
		// "how has your riding been this year?": stats, then show(rides.months)
		// alone, the sentence meant to follow its result. It used to end the
		// turn with the card and no words.
		const months = async () => {
			const { ev } = await turn("how far?", [{ content: [use("stats", RIDES, "toolu_1")] }, { content: [use("show", { ids: ["rides.months"] }, "toolu_2")] }, { content: [text("x")] }]);
			return (ev.find((e) => e.type === "widget" && (e.data as { title: string }).title === "bay wheels · miles by month") as { data: { parts: { display?: string }[] } }).data.parts[0]!.display!;
		};
		const year = await months();
		const said = `I've ridden ${year} miles this year.`;
		const { ev, fake, reply, kept } = await turn("how has your riding been this year?", [
			{ content: [use("stats", RIDES, "toolu_1")] },
			{ content: [use("show", { ids: ["rides.months"] }, "toolu_2")] },
			{ content: [text(said)] },
		]);
		expect(cards(ev)).toEqual(["w1 bay wheels · lifetime", "w1 bay wheels · miles by month"]);
		expect(words(ev)).toBe(said);
		expect(fake.sent).toHaveLength(3);
		expect(fake.sent[2]!.tool_choice).toEqual({ type: "none" });
		const told = fake.sent[2]!.messages.at(-1)!.content as { tool_use_id: string; content: string }[];
		expect(told).toEqual([{ type: "tool_result", tool_use_id: "toolu_2", content: expect.stringMatching(/^Shown: rides\.months .*\. Now write your sentence for the visitor; call no more tools\.$/) }]);
		expect(reply).toMatchObject({ used: "model", sentences: 1 });
		expect(kept!.rounds.at(-1)!.calls).toEqual([{ name: "show", input: { ids: ["rides.months"] } }]);
		expect(kept!.a).toBe(said);
	});
	test("before any words, and still none after: the template, never the card alone", async () => {
		const { ev, fake, reply } = await turn("how far?", [{ content: [use("stats", RIDES, "toolu_1")] }, { content: [use("show", { ids: ["rides.week"] }, "toolu_2")] }, { content: [] }]);
		expect(fake.sent).toHaveLength(3);
		expect(ev.some((e) => e.type === "text" && e.by === "template")).toBe(true);
		expect(reply).toMatchObject({ used: "template", reason: "empty" });
	});
	test("two shows in one wordless reply: each gets a result, so the next request is valid; the first is applied", async () => {
		const { ev, fake } = await turn("how far?", [{ content: [use("stats", RIDES, "toolu_1")] }, { content: [use("show", { ids: ["rides.week"] }, "toolu_2"), use("show", { ids: ["rides.total"] }, "toolu_3")] }, { content: [text("A steady week.")] }]);
		const told = fake.sent[2]!.messages.at(-1)!.content as { tool_use_id: string; is_error?: boolean }[];
		expect(told.map((r) => [r.tool_use_id, r.is_error ?? false])).toEqual([["toolu_2", false], ["toolu_3", true]]);
		expect([words(ev), cards(ev).at(-1)]).toEqual(["A steady week.", "w1 bay wheels · last 7 days"]);
	});
	test("before any words, then a tool instead of words: the cap and the template, no second show", async () => {
		const { ev, fake, reply } = await turn("how far?", [{ content: [use("stats", RIDES, "toolu_1")] }, { content: [use("show", { ids: ["rides.week"] }, "toolu_2")] }, { content: [use("show", { ids: ["rides.total"] }, "toolu_3")] }]);
		expect(fake.sent).toHaveLength(3);
		expect(cards(ev)).toEqual(["w1 bay wheels · lifetime", "w1 bay wheels · last 7 days"]);
		expect(ev.some((e) => e.type === "text" && e.by === "template")).toBe(true);
		expect(reply).toMatchObject({ used: "template", reason: "tool_cap" });
	});
	test("show([]): no card, so the template speaks", async () => {
		const { ev } = await turn("how far?", [{ content: [use("stats", RIDES, "toolu_1")] }, { content: [use("show", { ids: [] }, "toolu_2")] }]);
		expect(cards(ev)).toEqual(["w1 bay wheels · lifetime", "remove w1"]);
		expect(ev.some((e) => e.type === "text" && e.by === "template")).toBe(true);
	});
	test("an id not offered this turn (an earlier turn's, made up): the default stays", async () => {
		const { ev, kept } = await turn("how far?", [{ content: [use("stats", RIDES, "toolu_1")] }, { content: [text("Far."), use("show", { ids: ["music.now"] }, "toolu_2")] }]);
		expect(cards(ev)).toEqual(["w1 bay wheels · lifetime"]);
		expect(kept!.rounds.at(-1)!.results[0]).toEqual({ content: "Not shown: music.now wasn't offered this turn, so the default card stays.", error: true });
	});
	test("over three ids: refused at parse, the default stays", async () => {
		const { ev } = await turn("how far?", [{ content: [use("stats", RIDES, "toolu_1")] }, { content: [use("show", { ids: ["rides.total", "rides.week", "a", "b"] }, "toolu_2")] }]);
		expect(cards(ev)).toEqual(["w1 bay wheels · lifetime"]);
	});
	test("beside data tools: refused, the tools run, the model goes on", async () => {
		const { ev, fake } = await turn("how far?", [{ content: [use("stats", RIDES, "toolu_1"), use("show", { ids: ["rides.week"] }, "toolu_2")] }, { content: [text("Far.")] }]);
		expect(cards(ev)).toEqual(["w1 bay wheels · lifetime"]);
		expect((fake.sent[1]!.messages.at(-1)!.content as { tool_use_id: string; is_error?: boolean }[]).find((r) => r.tool_use_id === "toolu_2")?.is_error).toBe(true);
	});
	test("with no tool this turn (a greeting): ignored, the words stand", async () => {
		const { ev } = await turn("hey", [{ content: [text("Hey there."), use("show", { ids: [] }, "toolu_1")] }]);
		expect([words(ev), cards(ev)]).toEqual(["Hey there.", []]);
	});
	test("first, with no words and nothing offered (a guessed id): not the end; the model is told and calls the tool", async () => {
		const { ev, fake } = await turn("how far?", [{ content: [use("show", { ids: ["rides.total"] }, "toolu_0")] }, { content: [use("stats", RIDES, "toolu_1")] }, { content: [text("Far.")] }]);
		expect(fake.sent).toHaveLength(3);
		expect([words(ev), cards(ev)]).toEqual(["Far.", ["w1 bay wheels · lifetime"]]);
	});
	test("a lift's lately: its two cards keyed apart (lifting.lately, lifting.weeks), not .2", async () => {
		const lifting = memoryLoader(() => "", { live: stubLive(), rpc: dataStub(TODAY) });
		const fake = fakeStream({ content: [use("stats", { source: "lifting", metric: "workouts", by: "day" }, "toolu_1")] }, { content: [text("Steady.")] });
		for await (const _ of ask("how's the gym?", lifting, { today: TODAY, model: claudeModel(fake.stream, () => {}, { show: true }) }));
		const ids = resultOf(fake, 1, "toolu_1").blocks!.map((b) => b.id);
		expect(ids.slice(0, 2)).toEqual(["lifting.lately", "lifting.weeks"]);
	});
	test("past four rounds (writing's extra one), the show round is the one the transcript keeps last", () => {
		const r = (name: string) => ({ calls: [{ name, input: {} }], results: [{ content: name }] });
		expect(turnRecord("q", [r("a"), r("b"), r("c"), r("d"), r("show")], "x").rounds.map((x) => x.calls[0]!.name)).toEqual(["a", "b", "c", "show"]);
	});
	test("show off mid-session: a show refused beside data tools leaves its round's data calls in history", async () => {
		const history: Transcript = [{ q: "how far?", rounds: [{ calls: [{ name: "rides", input: { verb: "stats", metric: "miles", by: "total", period: "all_time" } }, { name: "show", input: { ids: [] } }], results: [{ content: "{}" }, { content: "x", error: true }] }], a: "Far." }];
		const off = await turn("and?", [{ content: [text("More.")] }], { history, show: false });
		const names = off.fake.sent[0]!.messages.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).flatMap((b) => (b.type === "tool_use" ? [b.name] : []));
		expect(names).toEqual(["stats"]);
	});
	test("after decline: ignored, the shrug", async () => {
		const { ev } = await turn("favorite color?", [{ content: [use("decline", { reason: "not_uploaded" }, "toolu_1"), use("show", { ids: [] }, "toolu_2")] }]);
		expect(ev.some((e) => e.type === "widget" && e.kind === "topics")).toBe(true);
	});
	test("not a round: three rounds of tools, then show on the last step, which may call it (tool_choice auto)", async () => {
		const r = (i: number) => ({ content: [use("stats", RIDES, `toolu_${i}`)] });
		const { ev, fake, reply } = await turn("keep going", [r(1), r(2), r(3), { content: [text("Far."), use("show", { ids: ["rides.week.3"] }, "toolu_4")] }]);
		expect(fake.sent[3]!.tool_choice).toBeUndefined();
		expect(cards(ev).at(-1)).toBe("w1 bay wheels · last 7 days");
		expect(reply).toMatchObject({ used: "model", rounds: 3 });
	});
	test("a data tool on the last step is the cap, as before", async () => {
		const r = (i: number) => ({ content: [use("stats", RIDES, `toolu_${i}`)] });
		const { reply } = await turn("keep going", [r(1), r(2), r(3), r(4)]);
		expect(reply).toMatchObject({ reason: "tool_cap" });
	});
	test("the show round replays to the next turn with show on, and is left out with it off", async () => {
		const { kept } = await turn("how far?", [{ content: [use("stats", RIDES, "toolu_1")] }, { content: [text("Far."), use("show", { ids: ["rides.week"] }, "toolu_2")] }]);
		const on = await turn("and before?", [{ content: [text("Before that, less.")] }], { history: [kept!] });
		const off = await turn("and before?", [{ content: [text("Before that, less.")] }], { history: [kept!], show: false });
		const names = (f: typeof on.fake) => f.sent[0]!.messages.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).flatMap((b) => (b.type === "tool_use" ? [b.name] : []));
		expect([names(on.fake), names(off.fake)]).toEqual([["stats", "show"], ["stats"]]);
	});
});
