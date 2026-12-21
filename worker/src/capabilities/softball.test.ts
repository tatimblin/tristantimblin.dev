import { describe, expect, test } from "bun:test";
import { CARDS, type Widget } from "@whois/chat-protocol/cards";
import { REGISTRY } from ".";
import { ungrounded } from "../ai/grounding";
import { memoryLoader } from "../core/source";
import { testLoader } from "../../test-support/data-stub";

// The stand-in's three softball seasons (test-support/data-stub.ts
// VOLO_SEASONS): Spring topped the table and lost the Final, Summer won the
// title, Fall is five games in with its sixth on Dec 22.
const TODAY = "2026-12-18";

async function run(input: Record<string, unknown>, empty: string[] = []) {
	const call = REGISTRY.call("softball", input, TODAY);
	if (!call) throw new Error(`doesn't parse: ${JSON.stringify(input)}`);
	const calls: { source: string; tool: string; input: Record<string, unknown> }[] = [];
	const o = await REGISTRY.run(call, { load: testLoader({ today: TODAY, empty, calls }), today: TODAY });
	return { ...o, calls };
}

/** The words are grounded in the facts and the cards' own text. */
const grounded = (o: Awaited<ReturnType<typeof run>>) => ungrounded(o.text, [...o.facts, ...o.widgets.map((w) => w.text)]);
/** Every card fits its kind's schema, as the page checks it. */
const valid = (ws: Widget[]) => ws.every((w) => CARDS.get(`${w.kind}@${w.v}`)!.schema.safeParse(w.data).success);
const data = <T>(o: { widgets: Widget[] }) => o.widgets[0]!.data as T;

describe("softball", () => {
	test("record, career: every softball game's record as a tally, with titles, Finals and run differential", async () => {
		const o = await run({ verb: "stats", metric: "record", by: "total" });
		expect(o.calls).toEqual([{ source: "volo", tool: "seasons", input: { sport: "softball" } }]);
		expect(o.text).toBe("I'm 14–6–1 in softball over 3 seasons, with a title.");
		expect(o.widgets.map((w) => w.kind)).toEqual(["tally"]);
		expect(valid(o.widgets)).toBe(true);
		expect(data<{ display: string; items: { label: string; value: string }[] }>(o)).toMatchObject({
			display: "14–6–1",
			items: [
				{ label: "seasons", value: "3" },
				{ label: "title", value: "1" },
				{ label: "finals", value: "2" },
				{ label: "run differential", value: "+76" },
			],
		});
		expect(grounded(o)).toEqual([]);
	});

	test("record, latest: the season still running, its table place so far", async () => {
		const o = await run({ verb: "stats", metric: "record", by: "total", period: "this_season" });
		expect(o.text).toBe("We're 3–2 in Fall 2026, 2nd of 6 so far.");
		expect(data<{ window: { partial: boolean } }>(o).window.partial).toBe(true);
		expect(valid(o.widgets)).toBe(true);
		expect(grounded(o)).toEqual([]);
	});

	test("season, latest: a calendar row of W and L, the weeks then the bracket held open", async () => {
		const o = await run({ verb: "stats", metric: "record", by: "game", period: "this_season" });
		expect(o.text).toBe("Fall 2026 is 3–2 so far, 2nd of 6 in the table.");
		const d = data<{ columns: string[]; rows: { label: string; cells: { state: string; mark?: string }[] }[]; stats: { label: string; display: string }[] }>(o);
		expect(o.widgets[0]!.kind).toBe("calendar");
		expect(d.columns).toEqual(["1", "2", "3", "4", "5", "6", "SF", "F"]);
		expect(d.rows).toHaveLength(1);
		expect(d.rows[0]!.cells.map((c) => c.mark ?? c.state)).toEqual(["W", "L", "W", "L", "W", "future", "future", "future"]);
		expect(d.stats).toEqual([
			{ label: "record", display: "3–2" },
			{ label: "finish", display: "2nd of 6 so far" },
			{ label: "runs", display: "+10" },
		]);
		expect(valid(o.widgets)).toBe(true);
		expect(grounded(o)).toEqual([]);
	});

	test("season, career: a row a season, and each one's finish after the playoffs: topping the table and losing the Final is 2nd, not 1st", async () => {
		const o = await run({ verb: "stats", metric: "record", by: "game" });
		const d = data<{ rows: { label: string; cells: { mark?: string }[] }[] }>(o);
		expect(d.rows.map((r) => r.label)).toEqual(["Spring 2026", "Summer 2026", "Fall 2026"]);
		expect(d.rows[0]!.cells.map((c) => c.mark).join("")).toBe("WWLWWWWL");
		const seasons = (JSON.parse(o.content).data as { seasons: { season: string; finish: string; tableRank?: string; champion: boolean }[] }).seasons;
		expect(seasons.map((s) => [s.season, s.finish, s.tableRank, s.champion])).toEqual([
			["Fall 2026", "2nd of 6 so far", undefined, false],
			["Summer 2026", "1st of 8", "2nd", true],
			["Spring 2026", "2nd of 8", "1st", false],
		]);
		expect(o.text).toBe("I'm 14–6–1 over 3 softball seasons, with 1 title in 2 Finals.");
		expect(valid(o.widgets)).toBe(true);
		expect(grounded(o)).toEqual([]);
	});

	test("next: the day, kick-off and opponent as a list row; never a place", async () => {
		const o = await run({ verb: "now" });
		expect(o.calls).toEqual([{ source: "volo", tool: "next", input: { sport: "softball" } }]);
		expect(o.text).toBe("My next softball game is Tuesday, Dec 22 at 8:00 PM against Foxtrots.");
		expect(data<unknown>(o)).toEqual({ name: "volo", title: "softball · next game", items: [{ label: "Tue Dec 22", value: "8:00 PM", detail: "vs Foxtrots · week 6" }] });
		expect(JSON.stringify([o.content, o.widgets])).not.toMatch(/timezone|America\/|venue|park/i);
		expect(grounded(o)).toEqual([]);
	});

	test("recent: the latest results, newest first; limit 1 is the last game", async () => {
		const o = await run({ verb: "list", sort: "newest", limit: 3 });
		expect(o.calls[0]!.input).toEqual({ limit: 3, sport: "softball" });
		expect(o.text).toBe("My last scored game was a 15–5 win against Echoes on Dec 15.");
		expect(data<{ items: unknown[] }>(o).items).toEqual([
			{ label: "Dec 15", value: "W 15–5", detail: "vs Echoes" },
			{ label: "Dec 8", value: "L 6–7", detail: "vs Deltas" },
			{ label: "Dec 1", value: "W 12–11", detail: "vs Charlies" },
		]);
		expect(grounded(o)).toEqual([]);
		const one = await run({ verb: "list", sort: "newest", limit: 1 });
		expect(data<{ title: string; items: unknown[] }>(one)).toMatchObject({ title: "softball · last game", items: [{ label: "Dec 15" }] });
	});

	test("runs, career: the running run differential at each season's end, as a series", async () => {
		const o = await run({ verb: "stats", metric: "runs", by: "total" });
		const d = data<{ headline: { display: string }; series: { points: { x: string; y: number }[] }[]; stats: unknown[] }>(o);
		expect(o.widgets[0]!.kind).toBe("series");
		expect(d.headline).toEqual({ display: "+76", unit: "runs" });
		expect(d.series[0]!.points).toEqual([
			{ x: "2026-06-10", y: 38 },
			{ x: "2026-09-08", y: 66 },
			{ x: "2026-12-15", y: 76 },
		]);
		expect(d.stats).toEqual([
			{ label: "scored", display: "214" },
			{ label: "allowed", display: "138" },
		]);
		expect(o.text).toBe("I'm +76 in runs over 3 softball seasons, 214 scored and 138 allowed.");
		expect(valid(o.widgets)).toBe(true);
		expect(grounded(o)).toEqual([]);
	});

	test("runs, latest: the season's own differential, game by game from zero", async () => {
		const o = await run({ verb: "stats", metric: "runs", by: "total", period: "this_season" });
		const d = data<{ series: { points: { y: number }[] }[] }>(o);
		// 10–4, 3–9, 12–11, 6–7, 15–5.
		expect(d.series[0]!.points.map((p) => p.y)).toEqual([6, 0, 1, 0, 10]);
		expect(o.text).toBe("We're +10 in runs in Fall 2026, 46 scored and 36 allowed.");
		expect(valid(o.widgets)).toBe(true);
		expect(grounded(o)).toEqual([]);
	});

	test("empty: no card, a plain sentence, for every view", async () => {
		const empty = ["volo.seasons", "volo.recent", "volo.next"];
		for (const [input, text] of [
			[{ verb: "stats", metric: "record", by: "total" }, "I haven't played any softball yet."],
			[{ verb: "stats", metric: "record", by: "game", period: "this_season" }, "I haven't played any softball yet."],
			[{ verb: "stats", metric: "runs", by: "total" }, "I haven't played any softball yet."],
			[{ verb: "list", sort: "newest" }, "I haven't played any softball yet."],
			[{ verb: "now" }, "I don't have a softball game on the schedule right now."],
		] as const) {
			const o = await run(input, empty);
			expect(o.ok).toBe(true);
			expect(o.widgets).toEqual([]);
			expect(o.text).toBe(text);
		}
	});

	test("no Data Worker: it can't reach it, no card", async () => {
		const call = REGISTRY.call("softball", { verb: "stats", metric: "record", by: "total" }, TODAY)!;
		const o = await REGISTRY.run(call, { load: memoryLoader(() => ""), today: TODAY });
		expect(o.ok).toBe(false);
		expect(o.text).toBe("I can't reach my softball stats right now.");
		expect(o.widgets).toEqual([]);
	});

	test("no tool of its own (now, list, stats), closed enums, at most 10 games; a topic with its suggestion", async () => {
		expect(REGISTRY.tools(TODAY).find((t) => t.name === "softball")).toBeUndefined();
		for (const bad of [
			{ verb: "stats", metric: "standings", by: "total" },
			{ verb: "stats", metric: "record", by: "total", period: "last_year" },
			{ verb: "stats", metric: "runs", by: "game" },
			{ verb: "list", sort: "newest", limit: 0 },
			{ verb: "stats", metric: "record", by: "total", sport: "volleyball" },
			{ view: "record" },
		])
			expect(REGISTRY.call("softball", bad, TODAY)).toBeNull();
		const calls: { source: string; tool: string; input: Record<string, unknown> }[] = [];
		await REGISTRY.run(REGISTRY.call("softball", { verb: "list", sort: "newest", limit: 15 }, TODAY)!, { load: testLoader({ today: TODAY, calls }), today: TODAY });
		expect(calls.map((c) => c.input.limit)).toEqual([10]);
		expect(REGISTRY.topical.map((c) => c.name)).toContain("softball");
		expect(REGISTRY.suggestion("how did your last softball season go?", TODAY)).toEqual({
			id: "softball.season",
			calls: [{ name: "softball", input: { verb: "stats", metric: "record", by: "game", period: "this_season", month: null, year: null } }],
		});
	});
});
