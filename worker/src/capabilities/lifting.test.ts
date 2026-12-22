import { describe, expect, test } from "bun:test";
import { REGISTRY } from ".";
import { ungrounded } from "../ai/grounding";
import { memoryLoader, type Load } from "../core/source";
import { testLoader } from "../../test-support/data-stub";
import { frameOf, partOf, rowsOf } from "../../test-support/cards";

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

describe("lifting: focus", () => {
	test("the top five groups with their share and sets, and the lightest", async () => {
		const calls: Calls = [];
		const o = await run({ verb: "stats", metric: "focus", by: "group" }, testLoader({ today: TODAY, calls }));
		expect(calls[0]).toEqual({ source: "hevy", tool: "muscles", input: { days: 28 } });
		expect(o.text).toBe("Mostly shoulders, triceps and biceps.");
		const d = frameOf(o.widgets[0]!);
		const rows = rowsOf(o.widgets[0]!);
		expect(d.title).toBe("gym · last 28 days");
		expect(rows).toHaveLength(6);
		expect(rows[0]).toEqual({ title: "shoulders", value: "16%", detail: "42 sets" });
		expect(rows.at(-1)).toEqual({ title: "lightest: lower back", value: "2%", detail: "6 sets" });
		expect(d.caption).toBe("Nov 17 – Dec 14");
		expect(grounded(o)).toEqual([]);
		expect(cardGrounded(o)).toEqual([]);
	});
	test("by region: upper body, legs, core", async () => {
		const o = await run({ verb: "stats", metric: "focus", by: "region" });
		expect(o.text).toBe("Legs get 30% of my sets.");
		expect(rowsOf(o.widgets[0]!).map((i) => i.title)).toEqual(["upper body", "legs", "core"]);
		expect(grounded(o)).toEqual([]);
		expect(labels(o).slice(0, 2)).toEqual(["what have you been training?", "how are your lifts going?"]);
	});
	test("empty", async () => {
		const o = await run({ verb: "stats", metric: "focus", by: "group" }, testLoader({ today: TODAY, empty: ["hevy.muscles"] }));
		expect(o.text).toBe("My gym log is empty right now.");
		expect(o.widgets).toEqual([]);
	});
});

describe("lifting: session", () => {
	test("Hevy's non-muscle groups (full body, cardio) light nothing named: not in the legend or the line", async () => {
		const session = {
			day: "2026-12-15",
			title: null,
			endedMinutesAgo: 5,
			minutes: 34,
			exercises: 3,
			workSets: 9,
			volume: 4000,
			groups: [
				{ group: "quadriceps", sets: 4, role: "primary" },
				{ group: "full_body", sets: 3, role: "primary" },
				{ group: "cardio", sets: 1, role: "secondary" },
				{ group: "glutes", sets: 2, role: "secondary" },
			],
			lifts: [{ name: "Front Squat", sets: 4 }],
			best: null,
		};
		const o = await run({ verb: "list", sort: "newest" }, answering({ session }));
		const legend = partOf(o.widgets[0]!, "body").legend!;
		expect(legend.map((l) => l.value).join(" ")).not.toMatch(/full body|cardio/);
		expect(legend[0]).toMatchObject({ label: "worked", value: "quads" });
		expect(o.text).not.toMatch(/full body|cardio/);
	});

	test("the newest, not today: rest or not yet, the figure lit, total lifted", async () => {
		const o = await run({ verb: "list", sort: "newest" });
		// Tuesday is a planned day: he may yet go.
		expect(o.text).toBe("Nothing yet today. Saturday was legs, and a new squat best.");
		expect(o.widgets[0]).toMatchObject({
			kind: "card",
			data: {
				name: "hevy",
				// Its title in the header; its time beside the sets; the news in the legend.
				title: "gym · saturday · leg day",
				parts: [
					{
						type: "body",
						source: "lifting",
						headline: { display: "19,856", unit: "lb lifted" },
						stats: [
							{ label: "work sets", display: "13" },
							{ label: "time", display: "62 min" },
						],
						legend: [
							{ label: "worked", value: "quads, hamstrings, calves", hot: true },
							{ label: "a little", value: "glutes, lower back" },
							{ label: "new best", value: "squat 275 lb", hot: true },
						],
					},
				],
				caption: "Dec 12",
			},
		});
		const groups = partOf(o.widgets[0]!, "body").groups;
		expect(groups).toContainEqual({ group: "quadriceps", level: 1 });
		expect(groups).toContainEqual({ group: "glutes", level: 0.55 });
		expect(grounded(o)).toEqual([]);
		expect(cardGrounded(o)).toEqual([]);
		// Monday is no planned day: a rest day.
		expect((await run({ verb: "list", sort: "newest" }, testLoader({ today: "2026-12-14" }), "2026-12-14")).text).toBe("Rest day today. Saturday was legs, and a new squat best.");
	});
	test("live: just finished, with the total", async () => {
		const o = await run(
			{ verb: "list", sort: "newest" },
			answering({
				session: {
					day: TODAY,
					title: null,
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
					best: null,
				},
			}),
		);
		expect(o.text).toBe("Just finished legs: 12,450 lb.");
		expect(o.widgets[0]!.data).toMatchObject({ title: "gym · today", parts: [{ live: { endedMinutesAgo: 35 }, headline: { display: "12,450", unit: "lb lifted" } }] });
		expect(grounded(o)).toEqual([]);
		expect(JSON.parse(o.content).data.note).toContain("just finished");
	});
	test("empty, unreachable", async () => {
		const empty = await run({ verb: "list", sort: "newest" }, testLoader({ today: TODAY, empty: ["hevy.session"] }));
		expect(empty.text).toBe("My gym log is empty right now.");
		expect(empty.widgets).toEqual([]);
		const down = await run({ verb: "list", sort: "newest" }, unreachable);
		expect(down.ok).toBe(false);
		expect(down.text).toBe("I can't reach my gym log right now.");
	});
	test("names lifts and its title to the model, never a time or an id", async () => {
		const o = await run({ verb: "list", sort: "newest" });
		expect(o.content).toContain("Squat (Barbell)");
		expect(o.content).toContain("Leg day");
		expect(o.content).not.toMatch(/T\d\d:\d\d|\bid\b/);
		expect(labels(o).slice(0, 2)).toEqual(["how's the gym going?", "what are you doing at the gym today?"]);
	});
});

describe("lifting: lately", () => {
	test("how the gym is going: the homepage's figure, four weeks day by day, planned days hit", async () => {
		const calls: Calls = [];
		const o = await run({ verb: "stats", metric: "workouts", by: "day" }, testLoader({ today: TODAY, calls }));
		expect(calls).toEqual([{ source: "hevy", tool: "lately", input: {} }]);
		expect(o.text).toBe("12 of 15 planned days lately, and a new squat best.");
		expect(o.widgets[0]).toMatchObject({
			kind: "card",
			data: {
				name: "hevy",
				title: "gym · worked lately",
				// Beside the figure, only news: a new best.
				parts: [{ type: "body", headline: { display: "275", unit: "lb" }, legend: [{ label: "new best", value: "squat · Dec 12", hot: true }] }],
				caption: "Dec 15",
			},
		});
		const d = partOf(o.widgets[0]!, "body");
		expect(d.stats).toBeUndefined();
		expect(d.groups[0]).toEqual({ group: "quadriceps", level: 0.55 });
		for (const g of d.groups) expect([1, 0.55, 0.25]).toContain(g.level);
		// Then the weeks, day by day.
		expect(o.widgets[1]).toMatchObject({
			kind: "card",
			data: {
				name: "hevy",
				title: "gym · last 4 weeks",
				parts: [
					{
						type: "grid",
						legend: [
							{ state: "on", label: "trained" },
							{ state: "miss", label: "missed" },
						],
					},
					{
						type: "figure",
						stats: [
							{ label: "planned days", value: "12/15" },
							{ label: "weeks on plan", value: "0" },
						],
					},
				],
				caption: "Nov 23 – Dec 15",
			},
		});
		const states = partOf(o.widgets[1]!, "grid").rows.map((w) => `${w.label} ${w.cells.map((x) => x.state).join(" ")}`);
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
		expect(labels(o).slice(0, 3)).toEqual(["what are you doing at the gym today?", "what have you been training?", "how are your lifts going?"]);
	});
	test("on plan: weeks running, and the region the heat sits in", async () => {
		const day = (d: string, planned: boolean, trained: boolean) => ({ day: d, planned, trained });
		const o = await run(
			{ verb: "stats", metric: "workouts", by: "day" },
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
		expect(o.widgets[0]!.data).toEqual({ name: "hevy", title: "gym · worked lately", parts: [{ type: "body", source: "lifting", groups: expect.any(Array) }], caption: "Dec 15" });
		expect(partOf(o.widgets[1]!, "grid").rows[1]!.cells.map((x) => x.state)).toEqual(["off", "today", "future", "future", "future", "future", "future"]);
		expect(grounded(o)).toEqual([]);
	});
	test("an empty log: said, no card; unreachable", async () => {
		const o = await run({ verb: "stats", metric: "workouts", by: "day" }, testLoader({ today: TODAY, empty: ["hevy.lately"] }));
		expect(o.text).toBe("My gym log is empty right now.");
		expect(o.widgets).toEqual([]);
		expect((await run({ verb: "stats", metric: "workouts", by: "day" }, unreachable)).ok).toBe(false);
	});
	test("no word of soreness anywhere it answers", async () => {
		const o = await run({ verb: "stats", metric: "workouts", by: "day" });
		expect(`${o.text} ${o.content} ${o.widgets.map((w) => w.text).join(" ")}`).not.toMatch(/sore|feeling it/i);
	});
});

describe("lifting: today", () => {
	test("nothing saved yet: the newest on this weekday, as the usual, never as done", async () => {
		const calls: Calls = [];
		// A Thursday: the stand-in hasn't saved today's yet.
		const THU = "2026-12-17";
		const o = await run({ verb: "now" }, testLoader({ today: THU, calls }), THU);
		expect(calls).toEqual([{ source: "hevy", tool: "session", input: { weekday: 4 } }]);
		expect(o.text).toBe("Thursdays are usually Shoulders and abs.");
		expect(o.widgets[0]).toMatchObject({
			kind: "card",
			data: {
				title: "gym · thursdays · shoulders and abs",
				parts: [{ type: "body", legend: [{ label: "usually", value: "shoulders, abs", hot: true }, { label: "a little", value: "triceps" }] }],
				caption: "Dec 10",
			},
		});
		const d = partOf(o.widgets[0]!, "body");
		expect(d.live).toBeUndefined();
		expect(d.headline).toBeUndefined();
		const data = JSON.parse(o.content).data;
		expect(data).toMatchObject({ view: "today", usual: { day: "2026-12-10" } });
		expect(data.note).toContain("not done today");
		expect(grounded(o)).toEqual([]);
		expect(cardGrounded(o)).toEqual([]);
		expect(labels(o).slice(0, 3)).toEqual(["how's the gym going?", "how are your lifts going?", "what have you been training?"]);
	});
	test("today's saved: the session as now, live within the hour", async () => {
		const today = { day: TODAY, title: "Leg day", endedMinutesAgo: 5, minutes: 41, exercises: 1, workSets: 4, volume: 9000, groups: [{ group: "quadriceps", sets: 4, role: "primary" }], lifts: [{ name: "Squat (Barbell)", sets: 4 }], best: null };
		const o = await run({ verb: "now" }, answering({ session: today }));
		expect(o.text).toBe("Just finished legs: 9,000 lb.");
		expect(o.widgets[0]!.data).toMatchObject({ title: "gym · today · leg day", parts: [{ live: { endedMinutesAgo: 5 }, stats: [{ label: "work sets", display: "4" }, { label: "time", display: "41 min" }] }] });
	});
	test("Sunday and Monday: a rest day, no card; a weekday he's never trained on, said", async () => {
		for (const day of ["2026-12-13", "2026-12-14"]) {
			const o = await run({ verb: "now" }, testLoader({ today: day }), day);
			expect(o.text).toBe("Rest day today.");
			expect(o.widgets).toEqual([]);
		}
		// The stand-in never trains on Fridays.
		const fri = await run({ verb: "now" }, testLoader({ today: "2026-12-18" }), "2026-12-18");
		expect(fri.text).toBe("I don't have a usual Friday workout yet.");
		expect(fri.widgets).toEqual([]);
		expect((await run({ verb: "now" }, unreachable)).ok).toBe(false);
	});
});

describe("lifting: progress", () => {
	test("one lift: the figure lit by its muscles, the estimated max, its line", async () => {
		const calls: Calls = [];
		const o = await run({ verb: "find", query: "bench" }, testLoader({ today: TODAY, calls }));
		expect(calls[0]).toEqual({ source: "hevy", tool: "progress", input: { exercise: "bench", weeks: 26 } });
		expect(o.text).toBe("Estimated 225 lb, from 188 for 6.");
		expect(o.widgets[0]).toMatchObject({
			kind: "card",
			data: {
				title: "gym · bench press",
				parts: [
					{
						type: "body",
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
					},
					// The max by week under the figure, its ends labelled.
					{ type: "chart", series: [{ label: "gym · bench press" }], ends: ["Jun 22 · 195", "Dec 7 · 225"] },
				],
				caption: "Jun 22 – Dec 14",
			},
		});
		expect(grounded(o)).toEqual([]);
		expect(cardGrounded(o)).toEqual([]);
		expect(labels(o).slice(0, 3)).toEqual(["what's your squat?", "what's your deadlift?", "how are your lifts going?"]);
	});
	test("no lift named: his main lifts as lines, each its gain", async () => {
		const o = await run({ verb: "stats", metric: "e1rm", by: "week" });
		expect(o.text).toBe("Bench press is up the most, +30 lb.");
		const d = partOf(o.widgets[0]!, "chart");
		expect(frameOf(o.widgets[0]!).title).toBe("gym · lifts, last 6 months");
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
	test("names resolve against his own lifts: the title first, then the words, then the most trained; ohp spelled out", async () => {
		const one = async (exercise: string) => frameOf((await run({ verb: "find", query: exercise })).widgets[0]!).title;
		expect(await one("squat")).toBe("gym · squat");
		expect(await one("Bench Press (Barbell)")).toBe("gym · bench press");
		// "press": the most trained of the presses (bench, every week).
		expect(await one("press")).toBe("gym · bench press");
		expect(await one("incline bench")).toBe("gym · incline bench press");
		expect(await one("ohp")).toBe("gym · overhead press");
	});
	test("an unknown lift: said briefly, no card; empty; unreachable", async () => {
		const o = await run({ verb: "find", query: "underwater basket weaving" });
		expect(o.text).toBe("I haven't done underwater basket weaving lately.");
		expect(o.widgets).toEqual([]);
		expect((await run({ verb: "stats", metric: "e1rm", by: "week" }, testLoader({ today: TODAY, empty: ["hevy.progress"] }))).text).toBe("My gym log is empty right now.");
		expect((await run({ verb: "find", query: "bench" }, unreachable)).ok).toBe(false);
	});
});

describe("lifting: input", () => {
	test("refused, for the model to fix: a split or span a metric doesn't take, more than one workout, a long name", () => {
		const error = (tool: string, input: Record<string, unknown>) => (REGISTRY.use(tool, { source: "lifting", ...input }, TODAY) as { error: string }).error;
		expect(error("stats", { metric: "workouts", by: "region" })).toBe('by: workouts answers "day", not "region"');
		expect(error("stats", { metric: "e1rm", by: "week", period: "last_7_days" })).toBe('period: e1rm answers none, not "last_7_days"');
		expect(error("list", { sort: "newest", limit: 2 })).toBe("limit: lifting answers 1, its newest workout, not 2");
		expect(error("find", { query: "x".repeat(61) })).toBe("query: Too big: expected string to have <=60 characters");
	});
	test("not even a call: unknown metrics and fields, a mix it doesn't answer", () => {
		for (const bad of [
			{ verb: "stats", metric: "weeks", by: "day" },
			{ verb: "stats", metric: "workouts", by: "day", extra: 1 },
			{ verb: "stats", metric: "workouts", by: "day", period: "this_week" },
			{ verb: "stats", metric: "workouts", by: "region" },
			{ verb: "list", sort: "newest", ago: 31 },
			{ verb: "stats", metric: "focus", by: "group", period: "this_year" },
			{ verb: "find", query: "x".repeat(61) },
			{ view: "lately" },
		])
			expect(REGISTRY.call("lifting", bad, TODAY), JSON.stringify(bad)).toBeNull();
	});
	test("free questions, as typed", () => {
		const ask = (q: string) => REGISTRY.suggestion(q, TODAY);
		expect(ask("How's the gym going?")).toMatchObject({ id: "lifting.gym", calls: [{ name: "lifting", input: { verb: "stats", metric: "workouts", by: "day" } }] });
		expect(ask("what's your bench?")).toMatchObject({ calls: [{ name: "lifting", input: { verb: "find", query: "bench" } }] });
		expect(ask("what is your overhead press max")).toMatchObject({ calls: [{ name: "lifting", input: { verb: "find", query: "overhead press" } }] });
		expect(ask("do you skip leg day?")).toMatchObject({ calls: [{ input: { verb: "stats", metric: "focus", by: "region" } }] });
		// Not a lift: the model's.
		expect(ask("what's your name?")).toBeNull();
		// Consistency is lately's; today's plan, today's.
		expect(ask("how consistent have you been at the gym?")).toMatchObject({ calls: [{ name: "lifting", input: { verb: "stats", metric: "workouts", by: "day" } }] });
		expect(ask("What are you doing at the gym today?")).toMatchObject({ calls: [{ name: "lifting", input: { verb: "now" } }] });
		expect(ask("what's your workout today?")).toMatchObject({ calls: [{ name: "lifting", input: { verb: "now" } }] });
	});
});
