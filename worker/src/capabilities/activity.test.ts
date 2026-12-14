import { describe, expect, test } from "bun:test";
import { REGISTRY } from ".";
import { ungrounded } from "../ai/grounding";
import { memoryLoader } from "../core/source";
import { localDate } from "@whois/domain/time";
import { dataStub, testLoader } from "../../test-support/data-stub";

/** Runs activity on the stand-in Data Worker, as of `today`. */
async function run(input: Record<string, unknown>, today = "2026-12-12") {
	const call = REGISTRY.call("activity", input, today);
	if (!call) throw new Error(`doesn't parse: ${JSON.stringify(input)}`);
	return REGISTRY.run(call, { load: testLoader({ today }), today });
}

/** Runs activity with `empty` Data Worker tools answering nothing. */
const runEmpty = (input: Record<string, unknown>, empty: string, today = "2026-12-12") =>
	REGISTRY.run(REGISTRY.call("activity", input, today)!, { load: testLoader({ today, empty: [empty] }), today });

/** Runs activity with no Data Worker at all: every load throws. */
const runUnreachable = (input: Record<string, unknown>, today = "2026-12-12") =>
	REGISTRY.run(REGISTRY.call("activity", input, today)!, { load: memoryLoader(() => ""), today });

/** No card, and the model told why (`none`): never a count. */
function expectNone(o: Awaited<ReturnType<typeof run>>, text: string) {
	expect(o.ok).toBe(true);
	expect(o.text).toBe(text);
	expect(o.widgets).toEqual([]);
	expect(JSON.parse(o.content).data).toMatchObject({ card: null, note: expect.stringContaining("No card") });
}

/** The load threw (`null`): it says it can't reach the data, no card. */
function expectUnreachable(o: Awaited<ReturnType<typeof run>>) {
	expect(o.ok).toBe(false);
	expect(o.text).toBe("I can't reach my activity data right now.");
	expect(o.widgets).toEqual([]);
}

/** The words are grounded in the facts and the card's own text. */
const grounded = (o: Awaited<ReturnType<typeof run>>) => ungrounded(o.text, [...o.facts, ...o.widgets.map((w) => w.text)]);

describe("activity: gym", () => {
	test("this week, partial: days trained so far, out of those planned, a tally card", async () => {
		// Saturday Dec 12, 2026: the log runs through Friday Dec 11.
		const o = await run({ source: "gym", measure: "days", period: "this_week" });
		expect(o.ok).toBe(true);
		expect(o.text).toBe("This week, through Dec 11, I've trained on 3 days. I'd planned 4 days so far.");
		expect(o.widgets).toHaveLength(1);
		const w = o.widgets[0]!;
		expect(w.kind).toBe("tally");
		expect(w.data).toMatchObject({
			name: "hevy",
			title: "gym · this week",
			value: 3,
			display: "3",
			window: { from: "2026-12-07", to: "2026-12-13", through: "2026-12-11", partial: true, rolling: false },
			target: { label: "planned so far", value: 4, display: "4" },
		});
		expect(grounded(o)).toEqual([]);
	});
	test("last week, whole: workouts", async () => {
		const o = await run({ source: "gym", measure: "workouts", period: "last_week" });
		expect(o.text).toBe("Last week (Nov 30 – Dec 6), I logged 4 workouts.");
		expect(o.widgets[0]!.data).toMatchObject({ title: "gym · last week", value: 4, window: { partial: false } });
		expect(grounded(o)).toEqual([]);
	});
	test("on a Monday this week has nothing in the log yet: no card, and why", async () => {
		const o = await run({ source: "gym", measure: "days", period: "this_week" }, "2026-12-14");
		expectNone(o, "This week only began today, and my gym log runs through yesterday, so there's nothing in it yet.");
	});
	test("an empty log: no card, and why", async () => {
		expectNone(await runEmpty({ source: "gym", measure: "days", period: "last_week" }, "hevy.weeks"), "My gym log has nothing for the week of Nov 30.");
	});
	test("no Data Worker: it can't reach it, no card", async () => {
		expectUnreachable(await runUnreachable({ source: "gym", measure: "days", period: "this_week" }));
	});
	test("a period or measure gym doesn't count is refused with what it takes", async () => {
		const a = await run({ source: "gym", measure: "days", period: "last_7_days" });
		expect(a.ok).toBe(false);
		expect(a.refused).toBe("gym answers this_week, last_week for now, not last_7_days.");
		const b = await run({ source: "gym", measure: "rides", period: "this_week" });
		expect(b.refused).toBe("gym counts days or workouts, not rides.");
	});
	test("a strict tool, enums only; not in the opening or the suggestions", () => {
		const def = REGISTRY.tools("2026-12-12").find((t) => t.name === "activity")!;
		expect(def.input_schema).toMatchObject({ required: ["source", "measure", "period"], additionalProperties: false });
		expect(REGISTRY.topical.map((c) => c.name)).not.toContain("activity");
	});
});

describe("activity: code", () => {
	test("this week, partial: contributions so far, the busiest day, a tally card", async () => {
		// Saturday Dec 12, 2026: the nightly read has today, barely begun.
		const o = await run({ source: "code", measure: "contributions", period: "this_week" });
		expect(o.ok).toBe(true);
		expect(o.text).toBe("This week, through Dec 12, I've made 15 contributions.");
		const w = o.widgets[0]!;
		expect(w.kind).toBe("tally");
		expect(w.data).toMatchObject({
			name: "github",
			title: "GitHub · this week",
			value: 15,
			window: { from: "2026-12-07", to: "2026-12-13", through: "2026-12-12", partial: true, rolling: false },
			items: [
				{ label: "active days", value: "5" },
				{ label: "busiest day", value: "Dec 7 (5)" },
			],
		});
		expect(w.data).not.toHaveProperty("compare");
		expect(grounded(o)).toEqual([]);
	});
	test("on Sunday this week isn't over: today is only the nightly read's first hours", async () => {
		const o = await run({ source: "code", measure: "contributions", period: "this_week" }, "2026-12-13");
		expect(o.text).toBe("This week, through Dec 13, I've made 15 contributions.");
		expect(o.widgets[0]!.data).toMatchObject({ window: { through: "2026-12-13", partial: true } });
	});
	test("last week, whole: active days, the difference of two sums", async () => {
		const calls: { source: string; tool: string; input: Record<string, unknown> }[] = [];
		const call = REGISTRY.call("activity", { source: "code", measure: "days", period: "last_week" }, "2026-12-12")!;
		const o = await REGISTRY.run(call, { load: testLoader({ today: "2026-12-12", calls }), today: "2026-12-12" });
		expect(o.text).toBe("Last week (Nov 30 – Dec 6), I was active on 5 days.");
		expect(o.widgets[0]!.data).toMatchObject({ title: "GitHub · last week", value: 5, window: { partial: false, through: "2026-12-06" } });
		expect(calls.map((c) => c.input.days)).toEqual([1, 13, 6]);
		expect(grounded(o)).toEqual([]);
	});
	test("the last 30 days, rolling: compared with the 30 days before", async () => {
		const o = await run({ source: "code", measure: "contributions", period: "last_30_days" });
		const d = o.widgets[0]!.data as { value: number; compare: { label: string; value: number; delta: number }; window: unknown };
		expect(d.window).toMatchObject({ from: "2026-11-12", to: "2026-12-11", rolling: true, partial: false });
		expect(d.compare.label).toBe("the 30 days before");
		expect(d.compare.delta).toBe(d.value - d.compare.value);
		expect(o.text).toStartWith(`In the last 30 days (Nov 12 – Dec 11), I made ${d.value} contributions. That's `);
		expect(grounded(o)).toEqual([]);
	});
	test("the last 7 days end yesterday (today is only begun): the same as the 7 days before", async () => {
		const o = await run({ source: "code", measure: "contributions", period: "last_7_days" });
		expect(o.text).toBe("In the last 7 days (Dec 5 – Dec 11), I made 15 contributions. That's the same as the 7 days before.");
	});
	test("an empty log: no card, and why", async () => {
		expectNone(await runEmpty({ source: "code", measure: "contributions", period: "this_week" }, "github.contributions"), "My GitHub log is empty right now.");
	});
	test("no Data Worker: it can't reach it, no card", async () => {
		expectUnreachable(await runUnreachable({ source: "code", measure: "contributions", period: "last_7_days" }));
	});
	test("a period or measure code doesn't count is refused with what it takes", async () => {
		const a = await run({ source: "code", measure: "workouts", period: "this_week" });
		expect(a.ok).toBe(false);
		expect(a.refused).toBe("code counts contributions or days, not workouts.");
		const b = await run({ source: "code", measure: "days", period: "this_month" });
		expect(b.refused).toBe("code answers this_week, last_week, last_7_days, last_30_days for now, not this_month.");
	});
});

test("today is San Francisco's date, not UTC's", () => {
	// 5pm Sunday in San Francisco is already Monday in UTC.
	expect(localDate(new Date("2026-12-14T01:00:00Z"))).toBe("2026-12-13");
	expect(localDate(new Date("2026-12-14T09:00:00Z"))).toBe("2026-12-14");
});

describe("activity: bike", () => {
	test("this month, partial: rides so far, miles and hours, a tally card", async () => {
		// Saturday Dec 12, 2026: Mon/Wed/Fri rides Dec 2, 4, 7, 9, 11.
		const o = await run({ source: "bike", measure: "rides", period: "this_month" });
		expect(o.ok).toBe(true);
		expect(o.text).toBe("This month, through Dec 12, I've taken 5 Bay Wheels rides.");
		expect(o.widgets).toHaveLength(1);
		const w = o.widgets[0]!;
		expect(w.kind).toBe("tally");
		expect(w.data).toMatchObject({
			name: "bike",
			title: "bike · this month",
			metric: "rides",
			value: 5,
			window: { from: "2026-12-01", to: "2026-12-31", through: "2026-12-12", partial: true, rolling: false },
			items: [
				{ label: "miles", value: "12.5" },
				{ label: "hours", value: "1.3" },
			],
		});
		expect(w.data).not.toHaveProperty("compare");
		expect(grounded(o)).toEqual([]);
	});
	test("last month, whole: compared with the whole month before", async () => {
		const o = await run({ source: "bike", measure: "rides", period: "last_month" });
		// November 2026: 13 Mon/Wed/Fri; October: 13.
		expect(o.text).toBe("In November 2026, I took 13 Bay Wheels rides. That's the same as October 2026.");
		expect(o.widgets[0]!.data).toMatchObject({
			title: "bike · last month",
			value: 13,
			window: { from: "2026-11-01", to: "2026-11-30", through: "2026-11-30", partial: false },
			compare: { label: "October 2026", value: 13, delta: 0 },
		});
		expect(grounded(o)).toEqual([]);
	});
	test("last month read short of its end (a late log) is still last month, not so far", async () => {
		// Wednesday Dec 2, 2026, with the log's last row on Nov 28.
		const call = REGISTRY.call("activity", { source: "bike", measure: "rides", period: "last_month" }, "2026-12-02")!;
		const o = await REGISTRY.run(call, { load: testLoader({ today: "2026-11-28" }), today: "2026-12-02" });
		expect(o.text).toStartWith("In November 2026, I took ");
		expect(o.text).not.toContain("so far");
		expect(o.widgets[0]!.data).toMatchObject({ window: { partial: false, through: "2026-11-28" } });
	});
	/** A Data Worker answering bike.months with `series`. */
	const withMonths = (series: unknown[]) => ({
		async call() {
			return { months: 3, through: "2026-11-30", series };
		},
	});
	const nov = { month: "2026-11", known: true, rides: 40, miles: 100, hours: 10, exact: true };
	async function lastMonth(series: unknown[]) {
		const call = REGISTRY.call("activity", { source: "bike", measure: "rides", period: "last_month" }, "2026-11-30")!;
		// Asked on Nov 30 about "last month": October.
		return REGISTRY.run(call, { load: memoryLoader(() => "", { rpc: withMonths(series) }), today: "2026-11-30" });
	}
	test("a month whose figure starts in the month before isn't the month: its dates, not exact, no compare", async () => {
		// The real October 2026: no log row Sep 15–30, so its 52 rides cover Sep 15 – Oct 31.
		const o = await lastMonth([{ month: "2026-09", known: true, rides: 20, miles: 50, hours: 5, exact: true }, { month: "2026-10", known: true, rides: 52, miles: 130, hours: 13, from: "2026-09-15", exact: false }, nov]);
		expect(o.text).toBe("From Sep 15 to Oct 31, I took 52 Bay Wheels rides. That figure isn't exact: my log has gaps around it.");
		expect(o.text).not.toContain("October");
		const d = o.widgets[0]!.data;
		expect(d).toMatchObject({ value: 52, exact: false, window: { from: "2026-09-15", to: "2026-10-31", through: "2026-10-31", partial: false } });
		expect(d).not.toHaveProperty("compare");
		expect(grounded(o)).toEqual([]);
	});
	test("the data Worker's exact is the word: a month cut short by a gap after it isn't the month", async () => {
		// Like the real November 2026: no log row on its last days, and the totals moved after.
		const o = await lastMonth([{ month: "2026-09", known: true, rides: 8, miles: 15.8, hours: 1.1, to: "2026-09-14", exact: false }, { month: "2026-10", known: true, rides: 29, miles: 54.6, hours: 4.1, to: "2026-10-29", exact: false }, nov]);
		expect(o.text).toBe("From Oct 1 to Oct 29, I took 29 Bay Wheels rides. That figure isn't exact: my log has gaps around it.");
		expect(o.widgets[0]!.data).toMatchObject({ exact: false, window: { from: "2026-10-01", to: "2026-10-31", through: "2026-10-29" } });
		expect(o.widgets[0]!.data).not.toHaveProperty("compare");
		expect(o.content).toContain("no row on the day after 2026-10-29");
		expect(grounded(o)).toEqual([]);
	});
	test("an exact month after an exact one is compared with it", async () => {
		const o = await lastMonth([{ month: "2026-09", known: true, rides: 20, miles: 50, hours: 5, exact: true }, { month: "2026-10", known: true, rides: 13, miles: 32.5, hours: 3.3, exact: true }, nov]);
		expect(o.widgets[0]!.data).toMatchObject({ exact: true, compare: { label: "September 2026", value: 20 } });
	});
	test("an exact month after an inexact one isn't compared with it", async () => {
		const o = await lastMonth([{ month: "2026-09", known: true, rides: 20, miles: 50, hours: 5, from: "2026-09-10", exact: false }, { month: "2026-10", known: true, rides: 13, miles: 32.5, hours: 3.3, exact: true }, nov]);
		expect(o.text).toBe("In October 2026, I took 13 Bay Wheels rides.");
		const d = o.widgets[0]!.data;
		expect(d).toMatchObject({ exact: true, window: { from: "2026-10-01", to: "2026-10-31" } });
		expect(d).not.toHaveProperty("compare");
	});
	test("a week of riding is refused, pointing at rides", async () => {
		const call = REGISTRY.call("activity", { source: "bike", measure: "rides", period: "this_week" }, "2026-12-12")!;
		const o = await REGISTRY.run(call, { load: testLoader({ today: "2026-12-12" }), today: "2026-12-12" });
		expect(o.ok).toBe(false);
		expect(o.refused).toBe("bike answers this_month, last_month for now, not this_week. For rides in a week, call rides instead.");
	});
	test("an empty log: no card, and why", async () => {
		expectNone(await runEmpty({ source: "bike", measure: "rides", period: "this_month" }, "bike.months"), "My ride log has nothing for December 2026.");
	});
	test("no Data Worker: it can't reach it, no card", async () => {
		expectUnreachable(await runUnreachable({ source: "bike", measure: "rides", period: "last_month" }));
	});
	test("gym days aren't a bike measure", async () => {
		const o = await run({ source: "bike", measure: "days", period: "this_month" });
		expect(o.ok).toBe(false);
		expect(o.refused).toBe("bike counts rides, not days.");
	});
});

// The data Worker is moving github.contributions and hevy.weeks to one-word
// keys and `through` (recipe A); it deploys apart from /ask, so /ask reads
// both shapes until it has. The stand-in still answers the old one: this
// rewrites its answers into the new one, and the output must not change.
describe("activity: the old and new data Worker shapes read the same", () => {
	type Raw = Record<string, unknown>;
	const toNew = (name: string, a: Raw): Raw => {
		if (name === "github.contributions") {
			const { to, activeDays, busiestDay, publicProjects, days: _, ...rest } = a;
			return to === undefined
				? { from: null, through: null, contributions: 0, active: 0, busiest: null, commits: 0, languages: [], projects: [] }
				: { ...rest, through: to, active: activeDays, busiest: busiestDay, projects: publicProjects };
		}
		if (name === "hevy.weeks") return { ...a, weeks: (a.weeks as Raw[]).map(({ to, ...w }) => ({ ...w, through: to })) };
		return a;
	};
	const runNew = (input: Record<string, unknown>, today = "2026-12-12", empty: string[] = []) => {
		const old = dataStub(today, [], { empty });
		const rpc = { call: async (source: string, tool: string, i?: Record<string, unknown>) => toNew(`${source}.${tool}`, (await old.call(source, tool, i)) as Raw) };
		return REGISTRY.run(REGISTRY.call("activity", input, today)!, { load: memoryLoader(() => "", { rpc }), today });
	};
	const cases: [Record<string, unknown>, string][] = [
		[{ source: "gym", measure: "days", period: "this_week" }, "2026-12-12"],
		[{ source: "gym", measure: "workouts", period: "last_week" }, "2026-12-12"],
		[{ source: "code", measure: "contributions", period: "this_week" }, "2026-12-12"],
		[{ source: "code", measure: "days", period: "last_week" }, "2026-12-12"],
		[{ source: "code", measure: "contributions", period: "last_30_days" }, "2026-12-13"],
	];
	for (const [input, today] of cases)
		test(`${input.source} ${input.measure} ${input.period}`, async () => {
			expect(await runNew(input, today)).toEqual(await run(input, today));
		});
	test("an empty GitHub log, new shape (`through` null): no card, and why", async () => {
		expectNone(await runNew({ source: "code", measure: "contributions", period: "this_week" }, "2026-12-12", ["github.contributions"]), "My GitHub log is empty right now.");
	});
	test("an empty gym log, new shape (`through` null): no card, and why", async () => {
		const old = dataStub("2026-12-12");
		const rpc = { call: async (source: string, tool: string, i?: Record<string, unknown>) => (tool === "weeks" ? { through: null, plan: "Tuesday to Saturday", weeks: [] } : old.call(source, tool, i)) };
		const o = await REGISTRY.run(REGISTRY.call("activity", { source: "gym", measure: "days", period: "this_week" }, "2026-12-12")!, { load: memoryLoader(() => "", { rpc }), today: "2026-12-12" });
		expectNone(o, "My gym log is empty right now.");
	});
});
