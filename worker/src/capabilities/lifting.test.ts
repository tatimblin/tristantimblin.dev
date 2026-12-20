import { describe, expect, test } from "bun:test";
import { REGISTRY } from ".";
import { ungrounded } from "../ai/grounding";
import { memoryLoader, type Load } from "../core/source";
import { weekdayOf } from "@whois/domain/hevy";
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
		const o = await run({ view: "session" }, answering({ session }));
		const legend = (o.widgets[0]!.data as { legend: { label: string; value: string }[] }).legend;
		expect(legend.map((l) => l.value).join(" ")).not.toMatch(/full body|cardio/);
		expect(legend[0]).toMatchObject({ label: "worked", value: "quads" });
		expect(o.text).not.toMatch(/full body|cardio/);
	});

	test("the newest, not today: rest or not yet, the figure lit, total lifted", async () => {
		const o = await run({ view: "session" });
		// Tuesday is a planned day: he may yet go.
		expect(o.text).toBe("Nothing yet today. Saturday was legs, and a new squat best.");
		expect(o.widgets[0]).toMatchObject({
			kind: "body",
			data: {
				name: "hevy",
				// Its title in the header; its time beside the sets; the news in the legend.
				title: "gym · saturday · leg day",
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
				caption: "Dec 12",
			},
		});
		const groups = (o.widgets[0]!.data as { groups: { group: string; level: number }[] }).groups;
		expect(groups).toContainEqual({ group: "quadriceps", level: 1 });
		expect(groups).toContainEqual({ group: "glutes", level: 0.55 });
		expect(grounded(o)).toEqual([]);
		expect(cardGrounded(o)).toEqual([]);
		// Monday is no planned day: a rest day.
		expect((await run({ view: "session" }, testLoader({ today: "2026-12-14" }), "2026-12-14")).text).toBe("Rest day today. Saturday was legs, and a new squat best.");
	});
	test("live: just finished, with the total", async () => {
		const o = await run(
			{ view: "session" },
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
		expect(o.widgets[0]!.data).toMatchObject({ title: "gym · today", live: { endedMinutesAgo: 35 }, headline: { display: "12,450", unit: "lb lifted" } });
		expect(grounded(o)).toEqual([]);
		expect(JSON.parse(o.content).data.note).toContain("just finished");
	});
	test("empty, unreachable", async () => {
		const empty = await run({ view: "session" }, testLoader({ today: TODAY, empty: ["hevy.session"] }));
		expect(empty.text).toBe("My gym log is empty right now.");
		expect(empty.widgets).toEqual([]);
		const down = await run({ view: "session" }, unreachable);
		expect(down.ok).toBe(false);
		expect(down.text).toBe("I can't reach my gym log right now.");
	});
	test("names lifts and its title to the model, never a time or an id", async () => {
		const o = await run({ view: "session" });
		expect(o.content).toContain("Squat (Barbell)");
		expect(o.content).toContain("Leg day");
		expect(o.content).not.toMatch(/T\d\d:\d\d|\bid\b/);
		expect(labels(o).slice(0, 2)).toEqual(["how's the gym going?", "what are you doing at the gym today?"]);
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
		expect(labels(o).slice(0, 3)).toEqual(["what are you doing at the gym today?", "what have you been training?", "how are your lifts going?"]);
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

describe("lifting: today", () => {
	test("nothing saved yet: the newest on this weekday, as the usual, never as done", async () => {
		const calls: Calls = [];
		// A Thursday: the stand-in hasn't saved today's yet.
		const THU = "2026-12-17";
		const o = await run({ view: "today" }, testLoader({ today: THU, calls }), THU);
		expect(calls).toEqual([{ source: "hevy", tool: "session", input: { weekday: 4 } }]);
		expect(o.text).toBe("Thursdays are usually Shoulders and abs.");
		expect(o.widgets[0]).toMatchObject({
			kind: "body",
			data: {
				title: "gym · thursdays · shoulders and abs",
				legend: [{ label: "usually", value: "shoulders, abs", hot: true }, { label: "a little", value: "triceps" }],
				caption: "Dec 10",
			},
		});
		const d = o.widgets[0]!.data as { live?: unknown; headline?: unknown };
		expect(d.live).toBeUndefined();
		expect(d.headline).toBeUndefined();
		const data = JSON.parse(o.content).data;
		expect(data).toMatchObject({ view: "today", usual: { day: "2026-12-10" } });
		expect(data.note).toContain("not done today");
		expect(grounded(o)).toEqual([]);
		expect(cardGrounded(o)).toEqual([]);
		expect(labels(o).slice(0, 3)).toEqual(["how's the gym going?", "how are your lifts going?", "what have you been training?"]);
	});
	test("today's saved: the session as now, live within the hour, and the next planned day's usual", async () => {
		const today = { day: TODAY, title: "Leg day", endedMinutesAgo: 5, minutes: 41, exercises: 1, workSets: 4, volume: 9000, groups: [{ group: "quadriceps", sets: 4, role: "primary" }], lifts: [{ name: "Squat (Barbell)", sets: 4 }], best: null };
		const o = await run({ view: "today" }, byWeekday({ 2: today }));
		expect(o.text).toBe("Just finished legs: 9,000 lb. Next up is Wednesday.");
		expect(o.widgets).toHaveLength(1);
		expect(o.widgets[0]!.data).toMatchObject({ title: "gym · today · leg day", live: { endedMinutesAgo: 5 }, stats: [{ label: "work sets", display: "4" }, { label: "time", display: "41 min" }] });
	});
	test("Sunday and Monday: a rest day, no card; a weekday he's never trained on, said", async () => {
		for (const day of ["2026-12-13", "2026-12-14"]) {
			const o = await run({ view: "today" }, testLoader({ today: day }), day);
			expect(o.text).toBe("Rest day today. Next up is Tuesday, usually chest and triceps.");
			expect(o.widgets).toEqual([]);
		}
		// The stand-in never trains on Fridays.
		const fri = await run({ view: "today" }, testLoader({ today: "2026-12-18" }), "2026-12-18");
		expect(fri.text).toBe("I don't have a usual Friday workout yet.");
		expect(fri.widgets).toEqual([]);
		expect((await run({ view: "today" }, unreachable)).ok).toBe(false);
	});
});

/** A Saturday's workout titled as a Monday routine: Hevy titles name his
 *  routines, not the days he does them. */
const workout = (day: string, title: string, group = "quadriceps") => ({
	day,
	title,
	endedMinutesAgo: null,
	minutes: 50,
	exercises: 1,
	workSets: 4,
	volume: 8000,
	groups: [{ group, sets: 4, role: "primary" }],
	lifts: [{ name: "Squat (Barbell)", sets: 4 }],
	best: null,
});
/** A Data Worker whose hevy `session({ weekday })` answers each weekday's newest from `on`, else nothing. */
const byWeekday = (on: Record<number, unknown>, calls: Calls = []): Load =>
	memoryLoader(() => "", {
		rpc: {
			call: async (source, tool, input = {}) => {
				calls.push({ source, tool, input });
				return { session: on[Number(input.weekday)] ?? null };
			},
		},
	});

describe("lifting: what's next", () => {
	test("trained Thursday: next is Friday, its usual planned and not done", async () => {
		const THU = "2026-12-17";
		const calls: Calls = [];
		const o = await run({ view: "today" }, byWeekday({ 4: workout(THU, "Shoulders"), 5: workout("2026-12-11", "Wed · Upper B", "chest") }, calls), THU);
		expect(calls.map((c) => c.input)).toEqual([{ weekday: 4 }, { weekday: 5 }]);
		expect(o.result).toMatchObject({ view: "session", next: { day: "Friday", usual: { day: "2026-12-11" } } });
		expect(o.text).toBe("Today was legs. Next up is Friday, usually chest.");
		// The card stays today's workout.
		expect(o.widgets).toHaveLength(1);
		expect(o.widgets[0]!.data).toMatchObject({ title: "gym · today · shoulders" });
		const data = JSON.parse(o.content).data;
		expect(data.next).toMatchObject({ day: "Friday", usual: { day: "2026-12-11", title: "Wed · Upper B" } });
		expect(data.note).toContain("his next planned day is Friday (2026-12-18)");
		expect(data.note).toContain("planned, not done");
		expect(grounded(o)).toEqual([]);
		expect(ungrounded("Next up is Friday, Dec 18: usually Wed · Upper B, chest.", o.facts)).toEqual([]);
	});
	test("trained Saturday: next is Tuesday, wrapping past the rest days, whatever the titles say", async () => {
		const SAT = "2026-12-19";
		const o = await run({ view: "today" }, byWeekday({ 6: workout(SAT, "Mon · Lower A"), 2: workout("2026-12-15", "Thu · Upper A", "chest") }), SAT);
		expect(o.result).toMatchObject({ next: { day: "Tuesday", usual: { day: "2026-12-15" } } });
		expect(o.text).toBe("Today was legs. Next up is Tuesday, usually chest.");
		expect(JSON.parse(o.content).data.note).toContain("his next planned day is Tuesday (2026-12-22)");
		expect(grounded(o)).toEqual([]);
	});
	test("a rest day (Sunday, Monday): no card, next is Tuesday", async () => {
		for (const day of ["2026-12-20", "2026-12-21"]) {
			const calls: Calls = [];
			const o = await run({ view: "today" }, byWeekday({ 2: workout("2026-12-15", "Push", "chest") }, calls), day);
			expect(calls.map((c) => c.input)).toEqual([{ weekday: weekdayOf(day) }, { weekday: 2 }]);
			expect(o.result).toMatchObject({ view: "rest", next: { day: "Tuesday", usual: { day: "2026-12-15" } } });
			expect(o.text).toBe("Rest day today. Next up is Tuesday, usually chest.");
			expect(o.widgets).toEqual([]);
			const data = JSON.parse(o.content).data;
			expect(data).toMatchObject({ view: "today", card: null, next: { day: "Tuesday" } });
			expect(data.note).toContain("is a rest day in his plan");
			expect(data.note).toContain("his next planned day is Tuesday (2026-12-22)");
			expect(grounded(o)).toEqual([]);
		}
	});
	test("no usual for the next weekday: usual null, the day still named", async () => {
		const THU = "2026-12-17";
		const o = await run({ view: "today" }, byWeekday({ 4: workout(THU, "Shoulders") }), THU);
		expect(o.result).toMatchObject({ next: { day: "Friday", usual: null } });
		expect(o.text).toBe("Today was legs. Next up is Friday.");
		expect(JSON.parse(o.content).data.note).toContain("no Friday workout yet");
		const rest = await run({ view: "today" }, byWeekday({}), "2026-12-20");
		expect(rest.result).toMatchObject({ view: "rest", next: { day: "Tuesday", usual: null } });
		expect(rest.text).toBe("Rest day today. Next up is Tuesday.");
	});
	test("not yet trained on a planned day: the usual alone, no next", async () => {
		const calls: Calls = [];
		const o = await run({ view: "today" }, byWeekday({ 4: workout("2026-12-10", "Shoulders") }, calls), "2026-12-17");
		expect(o.result).toMatchObject({ view: "usual" });
		expect(calls).toHaveLength(1);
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
	test("names resolve against his own lifts: the title first, then the words, then the most trained; ohp spelled out", async () => {
		const one = async (exercise: string) => ((await run({ view: "progress", exercise })).widgets[0]!.data as { title: string }).title;
		expect(await one("squat")).toBe("gym · squat");
		expect(await one("Bench Press (Barbell)")).toBe("gym · bench press");
		// "press": the most trained of the presses (bench, every week).
		expect(await one("press")).toBe("gym · bench press");
		expect(await one("incline bench")).toBe("gym · incline bench press");
		expect(await one("ohp")).toBe("gym · overhead press");
	});
	test("an unknown lift: said briefly, no card; empty; unreachable", async () => {
		const o = await run({ view: "progress", exercise: "underwater basket weaving" });
		expect(o.text).toBe("I haven't done underwater basket weaving lately.");
		expect(o.widgets).toEqual([]);
		expect((await run({ view: "progress" }, testLoader({ today: TODAY, empty: ["hevy.progress"] }))).text).toBe("My gym log is empty right now.");
		expect((await run({ view: "progress", exercise: "bench" }, unreachable)).ok).toBe(false);
	});
});

describe("lifting: input", () => {
	test("refused: a field the view doesn't take", async () => {
		for (const bad of [
			{ view: "lately", exercise: "bench" },
			{ view: "today", by: "region" },
			{ view: "session", weeks: 4 },
			{ view: "progress", weeks: 4 },
		]) {
			const o = await run(bad);
			expect(o.ok, JSON.stringify(bad)).toBe(false);
			expect(o.refused, JSON.stringify(bad)).toBeString();
		}
	});
	test("not even a call: unknown views and fields", () => {
		for (const bad of [{ view: "weeks" }, { view: "count" }, { view: "lately", extra: 1 }, { view: "lately", period: "this_week" }, { view: "session", ago: 31 }, { view: "focus", weeks: 8 }, { view: "progress", exercise: "x".repeat(61) }])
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
		// Consistency is lately's; today's plan, today's.
		expect(ask("how consistent have you been at the gym?")).toMatchObject({ calls: [{ name: "lifting", input: { view: "lately" } }] });
		expect(ask("What are you doing at the gym today?")).toMatchObject({ calls: [{ name: "lifting", input: { view: "today" } }] });
		expect(ask("what's your workout today?")).toMatchObject({ calls: [{ name: "lifting", input: { view: "today" } }] });
	});
});
