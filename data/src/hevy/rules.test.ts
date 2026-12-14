import { describe, expect, test } from "bun:test";
import { FIGURE_GROUPS } from "@whois/domain/hevy";
import { addDays } from "@whois/domain/time";
import type { HevyExercise, HevyWorkout } from "./api";
import {
	type Best,
	chartStart,
	daysBetween,
	estimatedMax,
	exerciseBests,
	HEAT_HALF_LIFE_DAYS,
	HEAT_WINDOW_DAYS,
	lastDay,
	localDate,
	muscleHeat,
	setEffort,
	summarise,
	type Template,
	windowStart,
} from "./rules";

/* Fixtures in the shapes of Hevy's GET /v1/workouts, /v1/exercise_templates/{id}
   and /v1/exercise_history/{id}. */
const set = (weight_kg: number | null, reps: number | null, type = "normal") => ({ type, weight_kg, reps });
const workout = (id: string, start_time: string, minutes: number, exercises: HevyExercise[]): HevyWorkout & { description: string } => ({
	id,
	title: `Workout ${id}`,
	description: "private note",
	start_time,
	end_time: new Date(Date.parse(start_time) + minutes * 60_000).toISOString(),
	exercises,
});

const templates = new Map<string, Template>([
	["BENCH", { title: "Bench Press", type: "weight_reps", primary_muscle_group: "chest", secondary_muscle_groups: ["triceps", "shoulders"] }],
	["CURL", { title: "Bicep Curl", type: "weight_reps", primary_muscle_group: "biceps", secondary_muscle_groups: [] }],
	["MISC", { title: "Misc", type: "weight_reps", primary_muscle_group: "other", secondary_muscle_groups: [] }],
]);

const user = { username: "me", url: "https://hevy.com/user/me", weight_unit: "lbs", id: "secret-user-id" };

describe("dates", () => {
	test("buckets by Pacific day, not UTC", () => {
		// 03:00 UTC Dec 2 is 7 PM Dec 1 in San Francisco.
		expect(localDate("2026-12-02T03:00:00Z")).toBe("2026-12-01");
	});

	test("the chart ends the day before the fetch and starts on the Monday seven weeks before that week's; the fetch reaches 20 more", () => {
		expect(lastDay("2026-12-04")).toBe("2026-12-03");
		expect(chartStart("2026-12-04")).toBe("2026-10-12");
		expect(windowStart("2026-12-04")).toBe("2026-09-22");
		// Fetched on a Monday: yesterday was Sunday, and the newest week is whole.
		expect(chartStart("2026-11-30")).toBe("2026-10-05");
	});
});

describe("effort", () => {
	const best = (b: Partial<Best>): Best => ({ e1rm: 0, reps: 0, dur: 0, w: 0, dist: 0, ...b });

	test("estimated max weighs reps", () => {
		expect(estimatedMax(100, 0)).toBe(100);
		expect(estimatedMax(60, 10)).toBeCloseTo(80);
	});

	test("a weighted set is its share of the best estimated max, times its reps", () => {
		expect(setEffort(templates.get("BENCH"), set(60, 10), best({ e1rm: 80 }))).toBeCloseTo(7.5);
		expect(setEffort(templates.get("BENCH"), set(80, 1), best({ e1rm: 80 }))).toBeCloseTo(1);
	});

	test("a bodyweight set is its reps at the rep max's share of a max", () => {
		const pullup = { title: "Pull Up", type: "bodyweight_reps", primary_muscle_group: "lats" };
		// Best 15 reps: each rep is 1 / (1 + 15/30) = 2/3 of a max.
		expect(setEffort(pullup, { type: "normal", reps: 9 }, best({ reps: 15 }))).toBeCloseTo(6);
		expect(setEffort({ ...pullup, type: "reps_only" }, { type: "normal", reps: 15 }, best({ reps: 15 }))).toBeCloseTo(10);
	});

	test("a hold is 7.5 at the longest hold, in proportion under it", () => {
		const plank = { title: "Plank", type: "duration", primary_muscle_group: "abdominals" };
		expect(setEffort(plank, { type: "normal", duration_seconds: 60 }, best({ dur: 60 }))).toBeCloseTo(7.5);
		expect(setEffort(plank, { type: "normal", duration_seconds: 30 }, best({ dur: 60 }))).toBeCloseTo(3.75);
	});

	test("cardio, stretches and warm-ups are no effort", () => {
		const b = best({ e1rm: 80, reps: 20, dur: 600 });
		expect(setEffort({ title: "Running", type: "duration", primary_muscle_group: "cardio" }, { type: "normal", duration_seconds: 600 }, b)).toBe(0);
		expect(setEffort({ title: "Hip Flexor Stretch", type: "duration", primary_muscle_group: "quadriceps" }, { type: "normal", duration_seconds: 60 }, b)).toBe(0);
		expect(setEffort(templates.get("BENCH"), set(60, 10, "warmup"), b)).toBe(0);
		expect(setEffort(undefined, set(60, 10), b)).toBe(0);
	});

	test("bests are all-time, from the history and the workouts both, warm-ups left out", () => {
		const history = new Map([["BENCH", [
			{ workout_start_time: "2025-01-01T18:00:00Z", weight_kg: 60, reps: 10, set_type: "normal" },
			{ workout_start_time: "2025-02-01T18:00:00Z", weight_kg: 200, reps: 1, set_type: "warmup" },
		]]]);
		const bests = exerciseBests(history, [workout("w", "2026-12-02T18:00:00Z", 60, [{ exercise_template_id: "CURL", sets: [set(20, 12)] }])]);
		expect(bests.get("BENCH").e1rm).toBeCloseTo(80);
		expect(bests.get("CURL")).toMatchObject({ reps: 12, w: 20 });
	});
});

describe("summarise", () => {
	// Fetched on Friday 4 Dec, early: the chart runs Mon 12 Oct – Thu 3 Dec, its
	// newest week (Mon 30 Nov – Sun 6 Dec) four days in, and the fetch day
	// itself, barely begun, is in no week.
	const today = "2026-12-04";
	// Noon Pacific, on a date.
	const on = (date: string, exercises: HevyExercise[]) => workout(`w${date}`, `${date}T20:00:00Z`, 60, exercises);
	const bench = (...sets: ReturnType<typeof set>[]) => ({ exercise_template_id: "BENCH", sets });
	const history = new Map([["BENCH", [{ workout_start_time: "2025-01-01T18:00:00Z", weight_kg: 60, reps: 10, set_type: "normal" }]]]);
	const workouts = [
		on("2026-12-04", [bench(set(60, 10))]), // the fetch day: not yet in the chart
		on("2026-12-02", [bench(set(20, 10, "warmup"), set(60, 10), set(60, 10)), { exercise_template_id: "MISC", sets: [set(null, null)] }]), // Wed
		on("2026-11-30", [bench(set(60, 10))]), // Mon: planned rest
		on("2026-11-28", [bench(set(60, 10))]), // Sat last week: after the same days
		on("2026-11-26", [bench(set(60, 10))]), // Thu last week: within them
		on("2026-10-05", [bench(set(60, 10))]), // the lead-in week
		on("2026-09-01", [bench(set(60, 10))]), // before everything
	];
	const out = summarise({ workouts, templates, today, user, history });

	test("eight calendar weeks, Monday to Sunday; the newest has the days up to yesterday", () => {
		expect(out.weeks).toHaveLength(8);
		expect(out.weeks[0]).toMatchObject({ from: "2026-10-12", to: "2026-10-18", elapsed: 7 });
		expect(out.weeks.at(-2)).toMatchObject({ from: "2026-11-23", to: "2026-11-29", elapsed: 7 });
		expect(out.weeks.at(-1)).toMatchObject({ from: "2026-11-30", to: "2026-12-06", elapsed: 4 });
	});

	test("a week's effort sums its work sets (a warm-up, or a set with nothing logged, adds none)", () => {
		// Two sets of 60×10 against an 80 max on Wed, one on Mon: 3 × 7.5.
		expect(out.weeks.at(-1).effort).toBe(22.5);
		expect(out.weeks.at(-2).effort).toBe(15);
		expect(out.weeks[0].effort).toBe(0);
	});

	test("the change is like for like: the week in progress against the same days of the week before", () => {
		// Mon–Thu last week: Thursday's set, not Saturday's.
		expect(out.weeks.at(-1).before).toBe(7.5);
		// A whole week against the whole week before; the oldest against the lead-in.
		expect(out.weeks.at(-2).before).toBe(0);
		expect(out.weeks[0].before).toBe(7.5);
	});

	test("consistency counts the planned days (Tue–Sat) trained, of those that have happened", () => {
		expect(out.weeks.slice(0, -1).every((w) => w.planned === 5 && w.plan === 5)).toBe(true);
		expect(out.weeks.at(-1)).toMatchObject({ hit: 1, planned: 3, plan: 5 }); // Wednesday, of Tue–Thu; Monday is rest
		expect(out.weeks.at(-2).hit).toBe(2); // Thursday and Saturday
		expect(out.weeks[0].hit).toBe(0);
	});

	test("fetched on a Tuesday morning, the week has only Monday: no planned day yet", () => {
		const tue = summarise({ workouts, templates, today: "2026-12-01", user, history });
		expect(tue.weeks.at(-1)).toMatchObject({ from: "2026-11-30", elapsed: 1, effort: 7.5, before: 0, hit: 0, planned: 0, plan: 5 });
		expect(tue.days).toHaveLength(7 * 7 + 1);
	});

	test("fetched on a Monday, every week is whole, and a late Sunday workout is Sunday's", () => {
		// 9 PM Sunday 29 Nov in San Francisco is Monday in UTC.
		const late = workout("late", "2026-11-30T05:00:00Z", 60, [bench(set(60, 10))]);
		const mon = summarise({ workouts: [late], templates, today: "2026-11-30", user, history });
		expect(mon.weeks.at(-1)).toMatchObject({ from: "2026-11-23", to: "2026-11-29", elapsed: 7, effort: 7.5, planned: 5 });
		expect(mon.days).toHaveLength(56);
	});

	test("a day of heat for every day of the weeks up to yesterday, the figure's groups only", () => {
		expect(out.days).toHaveLength(7 * 7 + 4);
		expect(out.days.at(-1)).toEqual(muscleHeat(workouts, templates, "2026-12-03"));
		expect(out.days.at(-2)).toEqual(muscleHeat(workouts, templates, "2026-12-02"));
		expect(out.days.at(-2).chest).toBeGreaterThan(2); // Wednesday's two sets, and Monday's cooling
		// 12 Oct: the lead-in's one set a week on; 1 Sep is out of its window.
		expect(out.days[0]).toEqual({ chest: 0.2, triceps: 0.1, shoulders: 0.1 });
		expect(out.days.flatMap(Object.keys).every((g) => FIGURE_GROUPS.includes(g))).toBe(true);
	});

	test("publishes only aggregates: dates, effort, days kept, heat — no sets, weights, ids, titles or times", () => {
		expect(Object.keys(out)).toEqual(["username", "profileUrl", "weeks", "days"]);
		for (const w of out.weeks)
			expect(Object.keys(w)).toEqual(["from", "to", "elapsed", "effort", "before", "hit", "planned", "plan"]);
		for (const d of out.days) for (const v of Object.values(d)) expect(typeof v).toBe("number");
		const json = JSON.stringify(out);
		expect(json).not.toMatch(/T\d\d:\d\d/);
		expect(json).not.toContain("private note");
		expect(json).not.toContain("Workout");
		expect(json).not.toContain("Bench");
		expect(json).not.toContain("secret-user-id");
		expect(json).not.toMatch(/"w2026/);
		expect(json).not.toMatch(/weight|reps|sets|minutes|title|records|_time/);
	});
});

describe("muscle heat", () => {
	const today = "2026-12-02";
	// Noon Pacific, `ago` days before today.
	const on = (ago: number, exercises: HevyExercise[]) => workout(`w${ago}`, `${addDays(today, -ago)}T20:00:00Z`, 60, exercises);
	const curls = (n: number) => ({ exercise_template_id: "CURL", sets: Array.from({ length: n }, () => set(10, 10)) });

	test("whole days between two dates", () => {
		expect(daysBetween("2026-11-30", today)).toBe(2);
		expect(daysBetween(today, today)).toBe(0);
		expect(daysBetween("2026-10-31", "2026-11-02")).toBe(2); // across the DST change
	});

	test("today's sets count in full, and halve every half-life", () => {
		expect(HEAT_HALF_LIFE_DAYS).toBe(3);
		expect(muscleHeat([on(0, [curls(4)])], templates, today)).toEqual({ biceps: 4 });
		expect(muscleHeat([on(3, [curls(4)])], templates, today)).toEqual({ biceps: 2 });
		expect(muscleHeat([on(6, [curls(4)])], templates, today)).toEqual({ biceps: 1 });
		expect(muscleHeat([on(1, [curls(4)])], templates, today).biceps).toBeCloseTo(4 * 0.5 ** (1 / 3), 2);
	});

	test("days ago in Pacific time: a 7 PM workout yesterday is yesterday, not today in UTC", () => {
		const w = workout("pm", "2026-12-02T03:00:00Z", 60, [curls(4)]); // Dec 1, 7 PM
		expect(muscleHeat([w], templates, today).biceps).toBeCloseTo(4 * 0.5 ** (1 / 3), 2);
	});

	test("the primary group gets a full set, each secondary half", () => {
		const bench = { exercise_template_id: "BENCH", sets: [set(60, 10), set(60, 10)] };
		expect(muscleHeat([on(0, [bench])], templates, today)).toEqual({ chest: 2, triceps: 1, shoulders: 1 });
	});

	test("warm-ups, unknown templates and 'other' add nothing", () => {
		const w = on(0, [
			{ exercise_template_id: "CURL", sets: [set(5, 10, "warmup"), set(10, 10)] },
			{ exercise_template_id: "NOPE", sets: [set(10, 10)] },
			{ exercise_template_id: "MISC", sets: [set(10, 10)] },
		]);
		expect(muscleHeat([w], templates, today)).toEqual({ biceps: 1 });
	});

	test("sums workouts, hottest first, and stops at the window", () => {
		expect(HEAT_WINDOW_DAYS).toBe(21);
		const heat = muscleHeat(
			[on(0, [curls(1)]), on(0, [{ exercise_template_id: "BENCH", sets: [set(60, 10), set(60, 10)] }]), on(20, [curls(64)]), on(21, [curls(100)])],
			templates,
			today,
		);
		// 64 sets 20 days ago are 64 × 0.5^(20/3) ≈ 0.63; the 21-day-old ones are out.
		expect(heat.biceps).toBeCloseTo(1 + 64 * 0.5 ** (20 / 3), 2);
		expect(Object.keys(heat)).toEqual(["chest", "biceps", "triceps", "shoulders"]);
	});

	test("a workout after today (a clock ahead) is not counted", () => {
		expect(muscleHeat([on(-1, [curls(3)])], templates, today)).toEqual({});
	});

	test("rounds to 2 decimals and drops what rounds to nothing", () => {
		expect(muscleHeat([on(1, [curls(1)])], templates, today)).toEqual({ biceps: 0.79 });
		expect(muscleHeat([on(20, [curls(1)])], templates, today)).toEqual({ biceps: 0.01 });
	});
});
