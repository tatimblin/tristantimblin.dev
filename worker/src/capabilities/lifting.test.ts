import { describe, expect, test } from "bun:test";
import { REGISTRY } from ".";
import { ungrounded } from "../ai/grounding";
import { memoryLoader, type Load } from "../core/source";
import { testLoader } from "../../test-support/data-stub";

// A Tuesday: the stand-in trained Saturday (legs), Thursday (shoulders and
// abs), Wednesday (pull) and Tuesday (push) the week before.
const TODAY = "2026-12-15";

type Calls = { source: string; tool: string; input: Record<string, unknown> }[];

async function run(input: Record<string, unknown>, load: Load = testLoader({ today: TODAY }), today = TODAY) {
	const call = REGISTRY.call("lifting", input, today);
	if (!call) throw new Error(`refused ${JSON.stringify(input)}`);
	return REGISTRY.run(call, { load, today });
}
/** The words are grounded in the facts alone (a model's reply is checked on them). */
const grounded = (o: Awaited<ReturnType<typeof run>>) => ungrounded(o.text, o.facts);
/** Every figure the card states is in the facts too. */
const cardGrounded = (o: Awaited<ReturnType<typeof run>>) => ungrounded(o.widgets.map((w) => w.text).join(". "), o.facts);
const unreachable = memoryLoader(() => "");
/** A Data Worker that answers one tool with `answer`. */
const answering = (answer: unknown): Load => memoryLoader(() => "", { rpc: { call: async () => answer } });
const labels = (o: Awaited<ReturnType<typeof run>>) => REGISTRY.next([{ call: o.call, result: o.result }], TODAY).map((x) => x.label);

describe("lifting: weeks", () => {
	test("whole weeks as columns out of five, days a week, planned days hit", async () => {
		const calls: Calls = [];
		const o = await run({ view: "weeks" }, testLoader({ today: TODAY, calls }));
		// One week more than shown: this week, not over, is left out.
		expect(calls).toEqual([{ source: "hevy", tool: "weeks", input: { weeks: 9 } }]);
		expect(o.text).toBe("4 days a week over the last 8 weeks.");
		expect(o.widgets[0]).toMatchObject({
			kind: "series",
			data: {
				name: "hevy",
				title: "gym · last 8 weeks",
				headline: { display: "4", unit: "days a week" },
				stats: [
					{ label: "planned days", display: "32/40" },
					{ label: "weeks on plan", display: "0" },
				],
				mode: "columns",
				target: 5,
				caption: "Oct 19 – Dec 13",
			},
		});
		const pts = (o.widgets[0]!.data as { series: { points: { x: string; y: number }[] }[] }).series[0]!.points;
		expect(pts).toHaveLength(8);
		expect(pts.at(-1)).toEqual({ x: "2026-12-07", y: 4 });
		expect(grounded(o)).toEqual([]);
		expect(cardGrounded(o)).toEqual([]);
	});
	test("weeks on plan count back from the newest whole week", async () => {
		const week = (from: string, hit: number) => ({ from, through: from, daysElapsed: 7, daysTrained: hit, workouts: hit, workSets: 0, effort: 0, plannedDays: 5, plannedDaysHit: hit });
		const o = await run({ view: "weeks", weeks: 3 }, answering({ through: "2026-12-14", plan: "Tuesday to Saturday", weeks: [week("2026-11-23", 3), week("2026-11-30", 5), week("2026-12-07", 5)] }));
		expect(o.text).toBe("4.3 days a week over the last 3 weeks.");
		expect((o.widgets[0]!.data as { stats: { display: string }[] }).stats).toEqual([
			{ label: "planned days", display: "13/15" },
			{ label: "weeks on plan", display: "2" },
		]);
	});
	test("an empty log: said, no card", async () => {
		const o = await run({ view: "weeks" }, testLoader({ today: TODAY, empty: ["hevy.weeks"] }));
		expect(o.text).toBe("My gym log is empty right now.");
		expect(o.widgets).toEqual([]);
	});
	test("follow-ups stay on lifting", async () => {
		expect(labels(await run({ view: "weeks" })).slice(0, 3)).toEqual(["what have you been training?", "how's the gym going?", "how are your lifts going?"]);
	});
});

describe("lifting: focus", () => {
	test("the top five groups with their share and sets, and the lightest", async () => {
		const calls: Calls = [];
		const o = await run({ view: "focus" }, testLoader({ today: TODAY, calls }));
		expect(calls[0]).toEqual({ source: "hevy", tool: "muscles", input: { days: 28 } });
		expect(o.text).toBe("Mostly shoulders, triceps and biceps.");
		const d = o.widgets[0]!.data as { title: string; items: { label: string; value: string; detail: string }[]; caption: string };
		expect(o.widgets[0]!.kind).toBe("list");
		expect(d.title).toBe("gym · last 28 days");
		expect(d.items).toHaveLength(6);
		expect(d.items[0]).toEqual({ label: "shoulders", value: "16%", detail: "42 sets" });
		expect(d.items.at(-1)).toEqual({ label: "lightest: lower back", value: "2%", detail: "6 sets" });
		expect(d.caption).toBe("Nov 17 – Dec 14");
		expect(grounded(o)).toEqual([]);
		expect(cardGrounded(o)).toEqual([]);
	});
	test("by region: upper body, legs, core", async () => {
		const o = await run({ view: "focus", by: "region" });
		expect(o.text).toBe("Legs get 30% of my sets.");
		expect((o.widgets[0]!.data as { items: { label: string }[] }).items.map((i) => i.label)).toEqual(["upper body", "legs", "core"]);
		expect(grounded(o)).toEqual([]);
		expect(labels(o).slice(0, 2)).toEqual(["what have you been training?", "how are your lifts going?"]);
	});
	test("empty", async () => {
		const o = await run({ view: "focus" }, testLoader({ today: TODAY, empty: ["hevy.muscles"] }));
		expect(o.text).toBe("My gym log is empty right now.");
		expect(o.widgets).toEqual([]);
	});
});

describe("lifting: session", () => {
	test("the newest, not today: rest or not yet, the figure lit, total lifted", async () => {
		const o = await run({ view: "session" });
		// Tuesday is a planned day: he may yet go.
		expect(o.text).toBe("Nothing yet today. Saturday was legs.");
		expect(o.widgets[0]).toMatchObject({
			kind: "body",
			data: {
				name: "hevy",
				title: "gym · saturday",
				headline: { display: "19,856", unit: "lb lifted" },
				stats: [{ label: "work sets", display: "13" }],
				legend: [
					{ label: "worked", value: "quads, hamstrings, calves", hot: true },
					{ label: "a little", value: "glutes, lower back" },
				],
				caption: "Dec 12",
			},
		});
		const groups = (o.widgets[0]!.data as { groups: { group: string; level: number }[] }).groups;
		expect(groups).toContainEqual({ group: "quadriceps", level: 1 });
		expect(groups).toContainEqual({ group: "glutes", level: 0.55 });
		expect(grounded(o)).toEqual([]);
		expect(cardGrounded(o)).toEqual([]);
		// Monday is no planned day: a rest day.
		expect((await run({ view: "session" }, testLoader({ today: "2026-12-14" }), "2026-12-14")).text).toBe("Rest day today. Saturday was legs.");
	});
	test("live: just finished, with the total", async () => {
		const o = await run(
			{ view: "session" },
			answering({
				session: {
					day: TODAY,
					endedMinutesAgo: 35,
					minutes: 60,
					exercises: 2,
					workSets: 6,
					volume: 12450,
					groups: [
						{ group: "quadriceps", sets: 4, role: "primary" },
						{ group: "glutes", sets: 2, role: "secondary" },
					],
					lifts: [{ name: "Squat (Barbell)", sets: 4 }],
				},
			}),
		);
		expect(o.text).toBe("Just finished legs: 12,450 lb.");
		expect(o.widgets[0]!.data).toMatchObject({ title: "gym · today", live: { endedMinutesAgo: 35 }, headline: { display: "12,450", unit: "lb lifted" } });
		expect(grounded(o)).toEqual([]);
		expect(JSON.parse(o.content).data.note).toContain("just finished");
	});
	test("ago steps back; too far back, empty, unreachable", async () => {
		const calls: Calls = [];
		const o = await run({ view: "session", ago: 1 }, testLoader({ today: TODAY, calls }));
		expect(calls[0]).toEqual({ source: "hevy", tool: "session", input: { ago: 1 } });
		expect(o.text).toBe("Thursday was shoulders and abs.");
		expect((await run({ view: "session", ago: 30 }, answering({ session: null }))).text).toBe("My gym log doesn't go back that far.");
		const empty = await run({ view: "session" }, testLoader({ today: TODAY, empty: ["hevy.session"] }));
		expect(empty.text).toBe("My gym log is empty right now.");
		expect(empty.widgets).toEqual([]);
		const down = await run({ view: "session" }, unreachable);
		expect(down.ok).toBe(false);
		expect(down.text).toBe("I can't reach my gym log right now.");
	});
	test("names lifts to the model, never a time or a workout title", async () => {
		const o = await run({ view: "session" });
		expect(o.content).toContain("Squat (Barbell)");
		expect(o.content).not.toMatch(/T\d\d:\d\d|\bid\b|title/);
		expect(labels(o).slice(0, 3)).toEqual(["and the workout before that?", "how's the gym going?", "how consistent have you been at the gym?"]);
	});
});

describe("lifting: lately", () => {
	test("how the gym is going: the homepage's figure, four weeks day by day, planned days hit", async () => {
		const calls: Calls = [];
		const o = await run({ view: "lately" }, testLoader({ today: TODAY, calls }));
		expect(calls).toEqual([{ source: "hevy", tool: "lately", input: {} }]);
		expect(o.text).toBe("12 of 15 planned days lately, and a new squat best.");
		expect(o.widgets[0]).toMatchObject({
			kind: "body",
			data: {
				name: "hevy",
				title: "gym · worked lately",
				// Beside the figure, only news: a new best.
				headline: { display: "275", unit: "lb" },
				legend: [{ label: "new best", value: "squat · Dec 12", hot: true }],
				caption: "Dec 15",
			},
		});
		const d = o.widgets[0]!.data as { groups: { group: string; level: number }[]; stats?: unknown };
		expect(d.stats).toBeUndefined();
		expect(d.groups[0]).toEqual({ group: "quadriceps", level: 0.55 });
		for (const g of d.groups) expect([1, 0.55, 0.25]).toContain(g.level);
		// Then the weeks, day by day.
		expect(o.widgets[1]).toMatchObject({
			kind: "calendar",
			data: {
				name: "hevy",
				title: "gym · last 4 weeks",
				legend: [
					{ state: "on", label: "trained" },
					{ state: "miss", label: "missed" },
				],
				stats: [
					{ label: "planned days", display: "12/15" },
					{ label: "weeks on plan", display: "0" },
				],
				caption: "Nov 23 – Dec 15",
			},
		});
		const states = (o.widgets[1]!.data as { rows: { label: string; cells: { state: string }[] }[] }).rows.map((w) => `${w.label} ${w.cells.map((x) => x.state).join(" ")}`);
		// The stand-in trains Tue, Wed, Thu and Sat; Friday's a planned day missed. Today (Tuesday) not yet.
		expect(states).toEqual([
			"Nov 23 off on on on miss on off",
			"Nov 30 off on on on miss on off",
			"Dec 7 off on on on miss on off",
			"Dec 14 off today future future future future future",
		]);
		expect(o.widgets[1]!.text).toContain("Dec 7   · ■ ■ ■ □ ■ ·");
		expect(grounded(o)).toEqual([]);
		expect(cardGrounded(o)).toEqual([]);
		expect(labels(o).slice(0, 3)).toEqual(["what did you do at the gym today?", "what have you been training?", "how are your lifts going?"]);
	});
	test("on plan: weeks running, and the region the heat sits in", async () => {
		const day = (d: string, planned: boolean, trained: boolean) => ({ day: d, planned, trained });
		const o = await run(
			{ view: "lately" },
			answering({
				through: TODAY,
				weeks: 2,
				groups: [
					{ group: "chest", level: 1 },
					{ group: "shoulders", level: 1 },
					{ group: "biceps", level: 0.55 },
					{ group: "quadriceps", level: 0.25 },
				],
				days: Array.from({ length: 14 }, (_, i) => {
					const d = new Date(Date.parse("2026-12-07T00:00:00Z") + i * 864e5).toISOString().slice(0, 10);
					const wd = i % 7;
					return day(d, wd >= 1 && wd <= 5, d < TODAY && wd >= 1 && wd <= 5);
				}),
				plannedDays: 5,
				plannedDaysHit: 5,
				weeksOnPlan: 2,
				record: null,
			}),
		);
		expect(o.text).toBe("On plan two weeks running, mostly upper body.");
		// No news: the figure alone.
		expect(o.widgets[0]!.data).toEqual({ name: "hevy", title: "gym · worked lately", groups: expect.any(Array), caption: "Dec 15" });
		expect((o.widgets[1]!.data as { rows: { cells: { state: string }[] }[] }).rows[1]!.cells.map((x) => x.state)).toEqual(["off", "today", "future", "future", "future", "future", "future"]);
		expect(grounded(o)).toEqual([]);
	});
	test("an empty log: said, no card; unreachable", async () => {
		const o = await run({ view: "lately" }, testLoader({ today: TODAY, empty: ["hevy.lately"] }));
		expect(o.text).toBe("My gym log is empty right now.");
		expect(o.widgets).toEqual([]);
		expect((await run({ view: "lately" }, unreachable)).ok).toBe(false);
	});
	test("no word of soreness anywhere it answers", async () => {
		const o = await run({ view: "lately" });
		expect(`${o.text} ${o.content} ${o.widgets.map((w) => w.text).join(" ")}`).not.toMatch(/sore|feeling it/i);
	});
});

describe("lifting: progress", () => {
	test("one lift: the figure lit by its muscles, the estimated max, its line", async () => {
		const calls: Calls = [];
		const o = await run({ view: "progress", exercise: "bench" }, testLoader({ today: TODAY, calls }));
		expect(calls[0]).toEqual({ source: "hevy", tool: "progress", input: { exercise: "bench", weeks: 26 } });
		expect(o.text).toBe("Estimated 225 lb, from 188 for 6.");
		expect(o.widgets[0]).toMatchObject({
			kind: "body",
			data: {
				title: "gym · bench press",
				groups: [
					{ group: "chest", level: 1 },
					{ group: "triceps", level: 0.55 },
					{ group: "shoulders", level: 0.55 },
				],
				headline: { display: "225", unit: "lb" },
				stats: [
					{ label: "best set", display: "188 × 6" },
					{ label: "since Jun 22", display: "+30 lb" },
				],
				line: { from: "195", to: "225" },
				caption: "Jun 22 – Dec 14",
			},
		});
		expect(grounded(o)).toEqual([]);
		expect(cardGrounded(o)).toEqual([]);
		expect(labels(o).slice(0, 3)).toEqual(["what's your squat?", "what's your deadlift?", "how are your lifts going?"]);
	});
	test("no lift named: his main lifts as lines, each its gain", async () => {
		const o = await run({ view: "progress" });
		expect(o.text).toBe("Bench press is up the most, +30 lb.");
		const d = o.widgets[0]!.data as { mode: string; title: string; series: { label: string; sub?: string; gain?: { display: string } }[] };
		expect(o.widgets[0]!.kind).toBe("series");
		expect(d.mode).toBe("line");
		expect(d.title).toBe("gym · lifts, last 6 months");
		expect(d.series.map((x) => `${x.label} (${x.sub}) ${x.gain?.display}`)).toEqual([
			"bench press (barbell) +30 lb",
			"deadlift (barbell) +30 lb",
			"overhead press (barbell) +30 lb",
			"squat (barbell) +30 lb",
		]);
		expect(grounded(o)).toEqual([]);
		expect(cardGrounded(o)).toEqual([]);
		expect(labels(o).slice(0, 3)).toEqual(["what's your bench?", "what's your squat?", "what's your deadlift?"]);
	});
	test("an unknown lift: said briefly, no card; empty; unreachable", async () => {
		const o = await run({ view: "progress", exercise: "underwater basket weaving" });
		expect(o.text).toBe("I don't have underwater basket weaving in my gym log.");
		expect(o.widgets).toEqual([]);
		expect((await run({ view: "progress" }, testLoader({ today: TODAY, empty: ["hevy.progress"] }))).text).toBe("My gym log is empty right now.");
		expect((await run({ view: "progress", exercise: "bench" }, unreachable)).ok).toBe(false);
	});
});

describe("lifting: input", () => {
	test("refused: a field the view doesn't take, weeks out of its range", async () => {
		for (const bad of [
			{ view: "weeks", exercise: "bench" },
			{ view: "lately", ago: 2 },
			{ view: "weeks", by: "region" },
			{ view: "session", weeks: 4 },
			{ view: "weeks", weeks: 30 },
			{ view: "progress", weeks: 2 },
		]) {
			const o = await run(bad);
			expect(o.ok, JSON.stringify(bad)).toBe(false);
			expect(o.refused, JSON.stringify(bad)).toBeString();
		}
	});
	test("not even a call: unknown views and fields", () => {
		for (const bad of [{ view: "month" }, { view: "weeks", extra: 1 }, { view: "session", ago: 31 }, { view: "progress", exercise: "x".repeat(61) }])
			expect(REGISTRY.call("lifting", bad, TODAY), JSON.stringify(bad)).toBeNull();
	});
	test("free questions, as typed", () => {
		const ask = (q: string) => REGISTRY.suggestion(q, TODAY);
		expect(ask("How's the gym going?")).toMatchObject({ id: "lifting.gym", calls: [{ name: "lifting", input: { view: "lately" } }] });
		expect(ask("what's your bench?")).toMatchObject({ calls: [{ name: "lifting", input: { view: "progress", exercise: "bench" } }] });
		expect(ask("what is your overhead press max")).toMatchObject({ calls: [{ name: "lifting", input: { view: "progress", exercise: "overhead press" } }] });
		expect(ask("do you skip leg day?")).toMatchObject({ calls: [{ input: { view: "focus", by: "region" } }] });
		// Not a lift: the model's.
		expect(ask("what's your name?")).toBeNull();
		// Day counts stay activity's.
		expect(ask("how many days did you train this week?")).toMatchObject({ calls: [{ name: "activity" }] });
	});
});
