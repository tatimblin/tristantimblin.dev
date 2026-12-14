/**
 * Hevy's rules: everything that turns Hevy API responses into
 * src/data/hevy.json, kept free of network calls so it can be unit tested
 * (rules.test.ts).
 */
import { addDays, mondayOf, TIME_ZONE } from "@whois/domain/time";
import type { HevySet, HevyTemplate, HevyWorkout } from "./api";

/** A set as a workout gives it (`type`) or as /exercise_history does (`set_type`). */
export type AnySet = HevySet & { set_type?: string | null };
/** A template as the rules read it: they never need its id. */
export type Template = Omit<HevyTemplate, "id">;
/** An exercise's all-time bests (exerciseBests). */
export interface Best {
	e1rm: number;
	reps: number;
	dur: number;
	w: number;
	dist: number;
}

// The card's chart: the last WEEKS calendar weeks, Monday to Sunday, the
// newest the week of YESTERDAY (lastDay): the nightly runs early in the
// Pacific morning, so the fetch day has barely begun and is in no week. The
// newest week is usually in progress: it has only its days up to yesterday
// (`elapsed`), and its change is like for like, against the same days of the
// week before. One more week before the oldest (the lead-in) is summed too,
// so the oldest week has a change of its own.
export const WEEK_DAYS = 7;
export const WEEKS = 8;

// The training plan the colour is read against: Tuesday to Saturday, by
// getUTCDay() of a "YYYY-MM-DD" date. Sunday and Monday are planned rest, so
// training then is never a hit and resting then never a miss.
export const PLANNED_DAYS = [2, 3, 4, 5, 6];

/** 0 (Sunday) – 6 (Saturday) of a "YYYY-MM-DD" date. */
const weekday = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay();

// Muscle heat: how recently and how much each group was trained. A set counts
// in full the day it is done and half as much every HEAT_HALF_LIFE_DAYS after,
// and nothing once it is HEAT_WINDOW_DAYS old (by then it is under 1%).
export const HEAT_WINDOW_DAYS = 21;
export const HEAT_HALF_LIFE_DAYS = 3;

// The Hevy groups the card's figure can show (src/widgets/hevy/hevy.ts
// GROUP_LAYERS, whose test holds the two together). Forearms, lower back,
// full body and cardio have no layer, so their heat is not published.
// Abdominals light the obliques too; the card copies them, so there is no
// obliques group here.
export const FIGURE_GROUPS = [
	"shoulders",
	"chest",
	"biceps",
	"triceps",
	"lats",
	"upper_back",
	"traps",
	"abdominals",
	"quadriceps",
	"hamstrings",
	"glutes",
	"calves",
];

// Days are bucketed in the owner's time zone: a 9 PM Pacific workout is
// tomorrow in UTC, and the chart would put it in the wrong day. en-CA formats
// as YYYY-MM-DD. One formatter for every call (not @whois/domain's localDate,
// which builds one per call and takes a Date): this runs for every workout on
// every one of the chart's days.
const LOCAL_DATE = new Intl.DateTimeFormat("en-CA", {
	timeZone: TIME_ZONE,
	year: "numeric",
	month: "2-digit",
	day: "2-digit",
});

/** "2026-12-02" for an instant, in TIME_ZONE. */
export const localDate = (iso: string) => LOCAL_DATE.format(new Date(iso));

/** Whole days from `from` to `to`, both "YYYY-MM-DD". */
export const daysBetween = (from: string, to: string) =>
	Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);

/** The last day the chart covers: the day before the fetch. */
export const lastDay = (today: string) => addDays(today, -1);

/** The first day the chart covers: the Monday WEEKS − 1 weeks before the
 *  week of its last day. */
export const chartStart = (today: string) => addDays(mondayOf(lastDay(today)), -(WEEKS - 1) * WEEK_DAYS);

/** The first day the fetch must reach back to: the oldest chart day's heat
 *  window (which also covers the lead-in week). */
export const windowStart = (today: string) =>
	addDays(chartStart(today), -Math.max(HEAT_WINDOW_DAYS - 1, WEEK_DAYS));

/** Warm-up sets are not work: they count toward neither effort nor heat.
 *  A workout's sets say `type`, /exercise_history's `set_type`. */
const isWorkSet = (set: AnySet) => (set.type ?? set.set_type) !== "warmup";

/**
 * Credits an exercise's work sets to the Hevy muscle groups it works:
 * `add(group, sets)` with a full set for its primary group and half for each
 * secondary — the usual way to credit a compound lift without double counting
 * it. An unknown template, or the group "other", gets nothing.
 */
function credit(exercise: NonNullable<HevyWorkout["exercises"]>[number], templates: Map<string, Template>, add: (group: string, sets: number) => void) {
	const template = templates.get(exercise.exercise_template_id);
	if (!template) return;
	const sets = (exercise.sets ?? []).filter(isWorkSet).length;
	const to = (group: string | undefined, share: number) => {
		if (group && group !== "other") add(group, sets * share);
	};
	to(template.primary_muscle_group, 1);
	for (const group of template.secondary_muscle_groups ?? []) to(group, 0.5);
}

/**
 * Heat per Hevy muscle group on `today`, hottest first: Σ over the workouts of
 * the last `windowDays` of (work sets × share) × 0.5^(daysAgo / halfLife),
 * where share is 1 for the exercise's primary group and 0.5 for each
 * secondary, and daysAgo is whole days in TIME_ZONE (0 for today). Warm-ups
 * and exercises with no known template are left out. Rounded to 2 decimals;
 * a group that rounds to 0 is dropped.
 */
export function muscleHeat(
	workouts: HevyWorkout[],
	templates: Map<string, Template>,
	today: string,
	{ windowDays = HEAT_WINDOW_DAYS, halfLife = HEAT_HALF_LIFE_DAYS } = {},
): Record<string, number> {
	const heat: Record<string, number> = {};
	for (const workout of workouts) {
		const ago = daysBetween(localDate(workout.start_time), today);
		if (ago < 0 || ago >= windowDays) continue;
		const decay = 0.5 ** (ago / halfLife);
		for (const exercise of workout.exercises ?? [])
			credit(exercise, templates, (g, n) => {
				if (n) heat[g] = (heat[g] ?? 0) + n * decay;
			});
	}
	return Object.fromEntries(
		Object.entries(heat)
			.map(([g, h]): [string, number] => [g, Math.round(h * 100) / 100])
			.filter(([, h]) => h > 0)
			.sort(([, a], [, b]) => b - a),
	);
}

/** Estimated one-rep max (Epley): the usual way to compare a heavy triple
 *  with a lighter set of ten. */
export const estimatedMax = (kg: number, reps: number) => kg * (1 + reps / 30);

// ── Effort ───────────────────────────────────────────────────────────────
// A week's height on the card is its EFFORT: every work set counted as a
// share of what the lifter can do on that exercise, so a heavy triple and a
// light set of fifteen weigh what they cost, and a week of curls is not
// dwarfed by one of deadlifts the way pounds moved would be.

/** A best-ever hold counts like a set of this many reps to failure. */
export const HOLD_REPS = 10;

/** Stretches and warm-up drills by title: work, but not effort. */
const MOBILITY = /stretch|hip flexor|arm swings|inchworm/i;

/**
 * Each exercise's all-time bests, by template id: the best estimated max
 * (e1rm), most reps, longest hold (dur, seconds), heaviest weight (w) and
 * longest distance (dist), over its work sets in `history` (template id →
 * /exercise_history entries) and in `workouts` (so an exercise whose history
 * could not be read still has a best).
 */
export function exerciseBests(history: Map<string, AnySet[]>, workouts: HevyWorkout[] = []): Map<string, Best> {
	const bests = new Map<string, Best>();
	const take = (id: string, s: AnySet) => {
		if (!isWorkSet(s)) return;
		const b = bests.get(id) ?? { e1rm: 0, reps: 0, dur: 0, w: 0, dist: 0 };
		const kg = s.weight_kg ?? 0;
		const reps = s.reps ?? 0;
		const dur = s.duration_seconds ?? 0;
		const dist = s.distance_meters ?? 0;
		if (kg > 0 && reps > 0) b.e1rm = Math.max(b.e1rm, estimatedMax(kg, reps));
		if (reps > 0) b.reps = Math.max(b.reps, reps);
		if (dur > 0) b.dur = Math.max(b.dur, dur);
		if (kg > 0) b.w = Math.max(b.w, kg);
		if (dist > 0) b.dist = Math.max(b.dist, dist);
		bests.set(id, b);
	};
	for (const [id, sets] of history) for (const s of sets) take(id, s);
	for (const w of workouts)
		for (const ex of w.exercises ?? []) for (const s of ex.sets ?? []) take(ex.exercise_template_id, s);
	return bests;
}

/**
 * One work set's effort, in "lifts' worth": (weight ÷ the exercise's best
 * estimated max) × reps. A bodyweight set's load is fixed, so its best reps
 * ever IS its rep max, and Epley puts every rep at 1 ÷ (1 + best ÷ 30) of a
 * max. A hold counts as HOLD_REPS such reps at its share of the longest hold
 * (×7.5 at the best), a loaded carry the same by weight and distance. Cardio,
 * stretches, warm-ups and anything unrecognised are 0.
 */
export function setEffort(template: Template | undefined, set: AnySet, best: Best | undefined): number {
	if (!template || !best || !isWorkSet(set)) return 0;
	if (template.primary_muscle_group === "cardio" || MOBILITY.test(template.title ?? "")) return 0;
	const type = template.type;
	const kg = set.weight_kg ?? 0;
	const reps = set.reps ?? 0;
	const dur = set.duration_seconds ?? 0;
	if (type === "weight_reps" && kg > 0 && reps > 0 && best.e1rm > 0) return (kg / best.e1rm) * reps;
	if (
		(type === "reps_only" || type === "bodyweight_reps" || type?.startsWith("bodyweight_assisted") || type === "weight_reps") &&
		reps > 0
	)
		return reps / (1 + best.reps / 30);
	const hold = HOLD_REPS / (1 + HOLD_REPS / 30);
	if (type === "duration" && dur > 0 && best.dur > 0) return hold * (dur / best.dur);
	if (type === "short_distance_weight" && kg > 0 && best.w > 0)
		return hold * (kg / best.w) * ((set.distance_meters || best.dist) / (best.dist || 1));
	return 0;
}

/** Each date's effort (setEffort summed), for the dates with any. */
export function dayEfforts(workouts: HevyWorkout[], templates: Map<string, Template>, bests: Map<string, Best>): Record<string, number> {
	const days: Record<string, number> = {};
	for (const w of workouts) {
		const date = localDate(w.start_time);
		for (const ex of w.exercises ?? []) {
			const template = templates.get(ex.exercise_template_id);
			const best = bests.get(ex.exercise_template_id);
			for (const set of ex.sets ?? []) {
				const e = setEffort(template, set, best);
				if (e > 0) days[date] = (days[date] ?? 0) + e;
			}
		}
	}
	return days;
}

const round = (n: number, places: number) => Math.round(n * 10 ** places) / 10 ** places;

/**
 * The public summary: only what the card shows, all of it aggregates. DATES
 * ONLY, NO TIMES OF DAY: this file ships to every visitor, and a history of
 * start times is a schedule of when its owner is at the gym. No sets,
 * weights, titles, notes, bodyweight or ids either:
 *
 * - `weeks`, oldest first, Monday to Sunday (`from`, `to`), each with:
 *   `elapsed`, its days up to the chart's last (7, but fewer in the week in
 *   progress); `effort` over them; `before`, the week before's effort over
 *   ITS first `elapsed` days (the change is like for like; for the oldest
 *   week, the lead-in's); `planned`, its planned days (PLANNED_DAYS) among
 *   those days, `hit`, how many of them had any effort, and `plan`, its
 *   planned days in all.
 * - `days`: for every day of the weeks up to the chart's last, oldest first
 *   (day i is weeks[0].from + i), each figure group's heat that day
 *   (muscleHeat, FIGURE_GROUPS only).
 */
export function summarise({
	workouts,
	templates,
	today,
	user,
	history = new Map(),
}: {
	/** Covering windowStart(today)..today. */
	workouts: HevyWorkout[];
	/** exercise_template_id → template. */
	templates: Map<string, Template>;
	/** The fetch day, "YYYY-MM-DD" in TIME_ZONE (the chart ends the day before it). */
	today: string;
	/** /v1/user/info `data`. */
	user: { username: string; url: string };
	/** Template id → /exercise_history. */
	history?: Map<string, AnySet[]>;
}) {
	const start = chartStart(today);
	const last = lastDay(today);
	const efforts = dayEfforts(workouts, templates, exerciseBests(history, workouts));
	// Effort over a week's first `days` days.
	const sum = (from: string, days: number) =>
		Array.from({ length: days }, (_, k) => efforts[addDays(from, k)] ?? 0).reduce((a, b) => a + b, 0);

	const weeks = Array.from({ length: WEEKS }, (_, i) => {
		const from = addDays(start, i * WEEK_DAYS);
		const elapsed = Math.min(WEEK_DAYS, daysBetween(from, last) + 1);
		let hit = 0;
		let planned = 0;
		let plan = 0;
		for (let k = 0; k < WEEK_DAYS; k++) {
			const date = addDays(from, k);
			if (!PLANNED_DAYS.includes(weekday(date))) continue;
			plan += 1;
			if (k >= elapsed) continue;
			planned += 1;
			if ((efforts[date] ?? 0) > 0) hit += 1;
		}
		return {
			from,
			to: addDays(from, WEEK_DAYS - 1),
			elapsed,
			effort: round(sum(from, elapsed), 1),
			before: round(sum(addDays(from, -WEEK_DAYS), elapsed), 1),
			hit,
			planned,
			plan,
		};
	});

	const groups = new Set<string>(FIGURE_GROUPS);
	const days = Array.from({ length: daysBetween(start, last) + 1 }, (_, i) =>
		Object.fromEntries(
			Object.entries(muscleHeat(workouts, templates, addDays(start, i))).filter(([g]) => groups.has(g)),
		),
	);

	return { username: user.username, profileUrl: user.url, weeks, days };
}
