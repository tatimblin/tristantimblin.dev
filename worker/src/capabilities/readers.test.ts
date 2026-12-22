import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { REGISTRY } from ".";
import { ungrounded } from "../ai/grounding";
import { memoryLoader } from "../core/source";
import { testLoader } from "../../test-support/data-stub";
import { frameOf, partOf, rowsOf } from "../../test-support/cards";

// The repo's posts index, as the site publishes it (top maps paths to posts).
const POSTS = readFileSync(new URL("../../../src/data/posts.json", import.meta.url), "utf8");
const text = (name: string) => (name === "posts.json" ? POSTS : "");

/** Runs readers on the stand-in Data Worker, as of `today` (Saturday Dec 12:
 *  counted through Friday Dec 11, from Jul 30). */
async function run(input: Record<string, unknown>, o: { today?: string; empty?: string[]; calls?: { source: string; tool: string; input: Record<string, unknown> }[] } = {}) {
	const today = o.today ?? "2026-12-12";
	const call = REGISTRY.call("readers", input, today);
	if (!call) throw new Error(`doesn't parse: ${JSON.stringify(input)}`);
	return REGISTRY.run(call, { load: testLoader({ today, text, empty: o.empty, calls: o.calls }), today });
}

const grounded = (o: Awaited<ReturnType<typeof run>>) => ungrounded(o.text, [...o.facts, ...o.widgets.map((w) => w.text)]);

describe("readers", () => {
	test("the last 30 days: a count card, compared with the 30 days before, the busiest day", async () => {
		const calls: { source: string; tool: string; input: Record<string, unknown> }[] = [];
		const o = await run({ verb: "stats", metric: "visitors", by: "total" }, { calls });
		expect(calls.map((c) => c.input)).toEqual([
			{ days: "all", by: "month" },
			{ days: 60, by: "day" },
		]);
		const w = o.widgets[0]!;
		expect(frameOf(w)).toMatchObject({ name: "pageviews", title: "readers · the last 30 days" });
		const d = partOf(w, "figure") as { value: number; stats: { label: string; value: string }[] };
		expect(d).toMatchObject({ source: "readers", unit: "visitors", note: "Nov 12 – Dec 11" });
		// Its words, as stat@1's were.
		expect(w.text).toStartWith(`readers · the last 30 days: ${d.value} visitors (Nov 12 – Dec 11). the 30 days before: `);
		// What the model reads: the count's window and comparison.
		const card = JSON.parse(o.content).data.card;
		expect(card).toMatchObject({ value: d.value, window: { from: "2026-11-12", to: "2026-12-11", through: "2026-12-11", rolling: true, partial: false }, compare: { label: "the 30 days before" } });
		expect(card.compare.delta).toBe(d.value - card.compare.value);
		expect(d.stats[0]!.label).toBe("the 30 days before");
		expect(d.stats[1]).toEqual({ label: "busiest day", value: "Nov 16 (9)" });
		expect(o.text).toStartWith(`In the last 30 days (Nov 12 – Dec 11), I had ${d.value} visitors. That's `);
		expect(grounded(o)).toEqual([]);
	});

	test("this month, so far; this year says when counting began", async () => {
		const month = await run({ verb: "stats", metric: "visitors", by: "total", period: "this_month" });
		expect(month.text).toMatch(/^This month, through Dec 11, I've had \d+ visitors\.$/);
		expect(JSON.parse(month.content).data.card).toMatchObject({ window: { from: "2026-12-01", to: "2026-12-31", partial: true } });
		expect(partOf(month.widgets[0]!, "figure")).toMatchObject({ note: "Dec 1 – Dec 11, so far" });
		const year = await run({ verb: "stats", metric: "visitors", by: "total", period: "this_year" });
		expect(JSON.parse(year.content).data.card).toMatchObject({ window: { label: "this year", from: "2026-07-30", partial: true } });
		expect(partOf(year.widgets[0]!, "figure").stats).toContainEqual({ label: "counted since", value: "Jul 30" });
		expect(grounded(year)).toEqual([]);
	});

	test("all time: the total since counting began, from one read", async () => {
		const calls: { source: string; tool: string; input: Record<string, unknown> }[] = [];
		const o = await run({ verb: "stats", metric: "visitors", by: "total", period: "all_time" }, { calls });
		expect(calls).toHaveLength(1);
		const d = partOf(o.widgets[0]!, "figure") as { value: number };
		expect(frameOf(o.widgets[0]!).title).toBe("readers · all time");
		expect(d).toMatchObject({ note: "Jul 30 – Dec 11" });
		expect(JSON.parse(o.content).data.card.window).toMatchObject({ label: "all time", from: "2026-07-30", to: "2026-12-11", rolling: false, partial: false });
		expect(o.text).toBe(`Since I started counting on Jul 30, I've had ${d.value.toLocaleString("en-US")} visitors.`);
		expect(grounded(o)).toEqual([]);
	});

	test("the trend: a line by day for 30 days, by week for the year and all time", async () => {
		const o = await run({ verb: "stats", metric: "visitors", by: "day", period: "last_30_days" });
		const w = o.widgets[0]!;
		// The total and the busiest day beside the line.
		expect(frameOf(w)).toMatchObject({ title: "readers · the last 30 days", caption: "Nov 12 – Dec 11" });
		expect(frameOf(w).parts.map((p) => p.type)).toEqual(["figure", "chart"]);
		expect(partOf(w, "figure").stats![0]!.label).toBe("busiest day");
		const line = partOf(w, "chart").series[0]!;
		expect(line.sub).toBe("a day");
		expect(line.points).toHaveLength(30);
		expect(grounded(o)).toEqual([]);
		const all = partOf((await run({ verb: "stats", metric: "visitors", by: "day", period: "all_time" })).widgets[0]!, "chart").series[0]!;
		expect(all.sub).toBe("a week");
		expect(all.points).toHaveLength(20);
		const year = partOf((await run({ verb: "stats", metric: "visitors", by: "day", period: "this_year" })).widgets[0]!, "chart").series[0]!;
		expect(year.sub).toBe("a week");
	});

	test("most read: the posts card, its reads in the month's place, under 10 not said", async () => {
		const o = await run({ verb: "list", sort: "top", period: "all_time", limit: 5 });
		const w = o.widgets[0]!;
		expect(frameOf(w).title).toBe("readers · most read, all time");
		expect(rowsOf(w).map((r) => r.lead)).toEqual(["30 reads", "22 reads", "16 reads", "a few reads"]);
		expect(rowsOf(w)[0]!.href).toBe("https://tristantimblin.dev/txt/no-honey-we-have-a-dashboard-at-home/");
		expect(o.text).toBe("My most read of all time is No Honey, We Have a Dashboard at Home.");
		expect(JSON.parse(o.content).data.pages.at(-1).reads).toBe("under 10");
		expect(o.facts).not.toContain("7");
		expect(grounded(o)).toEqual([]);
		// One, by default three; this year reads as the last 365 days.
		expect(rowsOf((await run({ verb: "list", sort: "top", period: "all_time", limit: 1 })).widgets[0]!)).toHaveLength(1);
		expect((await run({ verb: "list", sort: "top", period: "this_year" })).widgets[0]!.data).toMatchObject({ title: "readers · most read, the last 365 days" });
	});

	test("an empty count: no card, and why", async () => {
		for (const input of [{ verb: "stats", metric: "visitors", by: "total" }, { verb: "stats", metric: "visitors", by: "day" }, { verb: "list", sort: "top" }]) {
			const o = await run(input, { empty: ["pageviews.trend"] });
			expect(o.ok).toBe(true);
			expect(o.text).toBe("My visitor count is empty right now.");
			expect(o.widgets).toEqual([]);
		}
		const top = await run({ verb: "list", sort: "top" }, { empty: ["pageviews.top"] });
		expect(top.text).toBe("Nothing's been read in the last 30 days.");
		expect(top.widgets).toEqual([]);
	});

	test("this month before its first day is counted: nothing yet", async () => {
		const o = await run({ verb: "stats", metric: "visitors", by: "total", period: "this_month" }, { today: "2026-12-01" });
		expect(o.text).toBe("My visitor count runs through Nov 30, so there's nothing for this month yet.");
		expect(o.widgets).toEqual([]);
	});

	test("no Data Worker: it can't reach it, no card", async () => {
		const o = await REGISTRY.run(REGISTRY.call("readers", { verb: "stats", metric: "visitors", by: "total" }, "2026-12-12")!, { load: memoryLoader(() => ""), today: "2026-12-12" });
		expect(o.ok).toBe(false);
		expect(o.text).toBe("I can't reach my visitor count right now.");
		expect(o.widgets).toEqual([]);
	});

	test("no tool of its own (stats and list), part of the posts topic; its free questions", () => {
		expect(REGISTRY.tools("2026-12-12").find((t) => t.name === "readers")).toBeUndefined();
		expect(REGISTRY.topical.map((c) => c.name)).not.toContain("readers");
		expect(REGISTRY.suggestion("How many people read your site in the last 30 days?", "2026-12-12")).toMatchObject({
			calls: [{ name: "readers", input: { verb: "stats", metric: "visitors", by: "total", period: "last_30_days" } }],
		});
		for (const bad of [{ verb: "stats", metric: "visitors", by: "total", period: "yesterday" }, { verb: "stats", metric: "visitors", by: "week" }, { verb: "list", sort: "top", limit: 21 }, { verb: "list", sort: "top", month: "2026-11" }, { verb: "list", sort: "top", path: "/txt/x/" }, { view: "count" }]) expect(REGISTRY.call("readers", bad, "2026-12-12"), JSON.stringify(bad)).toBeNull();
	});
});
