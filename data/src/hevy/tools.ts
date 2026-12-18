// The Hevy tools: narrow, capped reads for the chat and the MCP server. PUBLIC,
// like the card: aggregates by week or by muscle group, dates only. Exercise
// names, workout titles and estimated maxes are public too (`progress`,
// `session`), in lb. `session` says one in its first hour as how long ago,
// never the clock. No ids, times of day or individual sets. The clock is ctx.now.

import { addDays, mondayOf } from "@whois/domain/time";
import { isPlanned, weekdayOf } from "@whois/domain/hevy";
import { FIGURE_GROUPS, heatLevel, layerOpacity } from "@whois/domain/hevy-figure";
import { credit, estimatedMax, HEAT_WINDOW_DAYS, lastDay, localDate, muscleHeat, WEEK_DAYS } from "./rules";
import type { DB } from "../db";
import type { HevyTemplate, HevyWorkout } from "./api";
import { BadInput, type Ctx, wholeNumber } from "../source";
import { dayOf } from "./collect";
import { loadTemplates, loadWorkouts } from "./read";

const round = (n: number, places: number) => Math.round(n * 10 ** places) / 10 ** places;
const synced = async (db: DB) => !!(await db.prepare("SELECT 1 FROM hevy_state WHERE key = 'synced_at'").first());

/** Work sets per Hevy muscle group over the last `days` days: a full set to
 *  an exercise's primary group, half to each secondary (rules.ts credit).
 *  Before the first sync, `from` and `through` are null. */
export async function hevyMuscles(db: DB, input: { days?: unknown }, ctx: Ctx) {
	const days = wholeNumber(input.days, "days", { min: 7, max: 90, dflt: 28 });
	if (!(await synced(db))) return { from: null, through: null, groups: [] };
	const last = lastDay(dayOf(ctx.now));
	const workouts = await loadWorkouts(db, addDays(last, -(days - 1)));
	const sets: Record<string, number> = muscleHeat(workouts, await loadTemplates(db), last, { windowDays: days, halfLife: Infinity });
	const total = Object.values(sets).reduce((a, b) => a + b, 0);
	return {
		from: addDays(last, -(days - 1)),
		through: last,
		groups: Object.entries(sets).map(([group, n]) => ({ group, sets: round(n, 1), percent: Math.round((n / total) * 100) })),
	};
}

/** How long after a workout ends `session` says it's live. */
export const LIVE_MINUTES = 60;

/** Minutes since a workout ended, while under LIVE_MINUTES ago; else null. */
const liveMinutes = (endTime: string, now: number) => {
	const ago = now - Date.parse(endTime) / 1000;
	return ago >= 0 && ago <= LIVE_MINUTES * 60 ? Math.floor(ago / 60) : null;
};

const workSets = (e: { sets?: { type?: string | null }[] }) => (e.sets ?? []).filter((s) => s.type !== "warmup").length;

/** The total lifted, in whole lb: weight × reps over the work sets that
 *  have both (bodyweight and duration sets add nothing). A total, never a set. */
const volume = (exercises: { sets?: { type?: string | null; weight_kg?: number | null; reps?: number | null }[] }[]) =>
	lb(exercises.flatMap((e) => e.sets ?? []).reduce((kg, s) => (s.type === "warmup" || !s.weight_kg || !s.reps ? kg : kg + s.weight_kg * s.reps), 0));

/** One workout, `ago` back from the newest that has ended (0, today's
 *  included); with `weekday` (0 Sunday to 6 Saturday), from the newest on
 *  that weekday, Pacific. Its day, its title, how long it took, its work
 *  sets by group (primary in full, secondaries half, each with its
 *  strongest role in it), its lifts in order, its volume (lb lifted), and
 *  `best`: the lift it set a new all-time best estimated max on (Epley, as
 *  `progress`; the biggest gain), else null. `endedMinutesAgo` while it's
 *  live, else null. With `id`, that workout (the webhook's). None that far
 *  back: `session` is null. */
export async function hevySession(db: DB, input: { ago?: unknown; weekday?: unknown; id?: unknown }, ctx: Ctx) {
	const ago = wholeNumber(input.ago, "ago", { min: 0, max: 30, dflt: 0 });
	const weekday = input.weekday === undefined || input.weekday === "" ? null : Number(input.weekday);
	if (weekday !== null && !(Number.isInteger(weekday) && weekday >= 0 && weekday <= 6)) throw new BadInput("weekday is a whole number from 0 (Sunday) to 6 (Saturday)");
	const { results } = await db
		.prepare("SELECT id, title, start_time, end_time FROM hevy_workouts WHERE end_time IS NOT NULL AND unixepoch(end_time) <= ?1 ORDER BY start_time DESC")
		.bind(ctx.now)
		.all<{ id: string; title: string | null; start_time: string; end_time: string }>();
	const w =
		typeof input.id === "string"
			? results.find((r) => r.id === input.id)
			: (weekday === null ? results : results.filter((r) => weekdayOf(localDate(r.start_time)) === weekday))[ago];
	if (!w) return { session: null };
	const day = localDate(w.start_time);
	const workout = (await loadWorkouts(db, day)).find((x) => x.id === w.id)!;
	const templates = await loadTemplates(db);
	const groups = new Map<string, { sets: number; primary: boolean }>();
	const lifts: { name: string; sets: number }[] = [];
	for (const e of workout.exercises ?? []) {
		credit(e, templates, (group, n, share) => {
			if (!n) return;
			const g = groups.get(group) ?? { sets: 0, primary: false };
			g.sets += n;
			g.primary ||= share === 1;
			groups.set(group, g);
		});
		const title = templates.get(e.exercise_template_id)?.title;
		if (title) lifts.push({ name: title, sets: workSets(e) });
	}
	const before = await bestsBefore(db, w.start_time);
	let best: { name: string; max: number; previous: number } | null = null;
	for (const [id, top] of topSets(workout, templates)) {
		const prev = before.get(id);
		const name = templates.get(id)?.title;
		if (prev === undefined || !name || lb(top) <= lb(prev)) continue;
		if (!best || lb(top) - lb(prev) > best.max - best.previous) best = { name, max: lb(top), previous: lb(prev) };
	}
	return {
		session: {
			day,
			title: w.title?.trim() || null,
			endedMinutesAgo: liveMinutes(w.end_time, ctx.now),
			minutes: Math.round((Date.parse(w.end_time) - Date.parse(w.start_time)) / 60000),
			exercises: workout.exercises?.length ?? 0,
			workSets: (workout.exercises ?? []).reduce((n, e) => n + workSets(e), 0),
			volume: volume(workout.exercises ?? []),
			groups: [...groups]
				.sort((a, b) => b[1].sets - a[1].sets || a[0].localeCompare(b[0]))
				.map(([group, g]) => ({ group, sets: round(g.sets, 1), role: g.primary ? ("primary" as const) : ("secondary" as const) })),
			lifts,
			best,
		},
	};
}

/** How many calendar weeks `lately` shows, this one included. */
export const LATELY_WEEKS = 4;
/** How many days back, today included, a new best counts as news. */
export const RECORD_DAYS = 14;
/** How many whole weeks back `lately` counts weeks on plan. */
const ON_PLAN_WEEKS = 26;

/** How the gym is going: the muscle figure as the homepage lights it
 *  today (muscleHeat with its 3-day half-life, through today, in the
 *  widget's three steps; figure groups only, hottest first); every day of
 *  the last `weeks` calendar weeks through this Sunday, planned (Tuesday to
 *  Saturday) and trained (a workout started by now; later days false);
 *  planned days hit in the window, counting the planned days through
 *  yesterday and today once trained; weeks on plan: whole weeks back from
 *  last week (up to ON_PLAN_WEEKS) with a workout every planned day; and `record`,
 *  the newest all-time best estimated max (Epley, sets of up to MAX_REPS,
 *  as `progress`) set in the last RECORD_DAYS days over an earlier best,
 *  in whole lb (ties: the bigger gain), else null. Before the first sync,
 *  `through` and `record` are null and the lists are empty. */
export async function hevyLately(db: DB, input: { weeks?: unknown }, ctx: Ctx) {
	const weeks = wholeNumber(input.weeks, "weeks", { min: 2, max: 8, dflt: LATELY_WEEKS });
	if (!(await synced(db))) return { through: null, weeks, groups: [], days: [], plannedDays: 0, plannedDaysHit: 0, weeksOnPlan: 0, record: null };
	const today = dayOf(ctx.now);
	const first = addDays(mondayOf(today), -(weeks - 1) * WEEK_DAYS);
	const since = addDays(today, -(HEAT_WINDOW_DAYS - 1));
	const workouts = (await loadWorkouts(db, first < since ? first : since)).filter((w) => Date.parse(w.start_time) / 1000 <= ctx.now);
	const trained = new Set(workouts.map((w) => localDate(w.start_time)));
	const days = Array.from({ length: weeks * WEEK_DAYS }, (_, i) => {
		const day = addDays(first, i);
		return { day, planned: isPlanned(day), trained: day <= today && trained.has(day) };
	});
	const counted = days.filter((d) => d.planned && (d.day < today || (d.day === today && d.trained)));
	const templates = await loadTemplates(db);
	const heat: Record<string, number> = muscleHeat(workouts, templates, today);
	// Whole weeks, newest first, from last week back, while every planned day was trained.
	const oldest = addDays(mondayOf(today), -ON_PLAN_WEEKS * WEEK_DAYS);
	const { results } = await db.prepare("SELECT start_time FROM hevy_workouts WHERE start_time >= ?1").bind(addDays(oldest, -1)).all<{ start_time: string }>();
	const done = new Set(results.map((r) => localDate(r.start_time)));
	let weeksOnPlan = 0;
	for (let monday = addDays(mondayOf(today), -WEEK_DAYS); monday >= oldest; monday = addDays(monday, -WEEK_DAYS)) {
		const planned = Array.from({ length: WEEK_DAYS }, (_, k) => addDays(monday, k)).filter(isPlanned);
		if (!planned.every((d) => done.has(d))) break;
		weeksOnPlan++;
	}
	return {
		through: today,
		weeks,
		groups: Object.entries(heat)
			.filter(([g]) => FIGURE_GROUPS.includes(g))
			.map(([group, h]) => ({ group, level: layerOpacity(heatLevel(h)) }))
			.filter((g): g is { group: string; level: 1 | 0.55 | 0.25 } => g.level > 0),
		days,
		plannedDays: counted.length,
		plannedDaysHit: counted.filter((d) => d.trained).length,
		weeksOnPlan,
		record: await newBest(db, workouts, templates, today),
	};
}

/** The newest new all-time best estimated max in the last RECORD_DAYS days,
 *  over the best of every set before it; null when none. One query for the
 *  bests before the window, then the window's sets in order. */
async function newBest(db: DB, workouts: HevyWorkout[], templates: Map<string, HevyTemplate>, today: string) {
	const since = addDays(today, -(RECORD_DAYS - 1));
	const recent = workouts.filter((w) => localDate(w.start_time) >= since).sort((a, b) => a.start_time.localeCompare(b.start_time));
	if (!recent.length) return null;
	const best = await bestsBefore(db, recent[0]!.start_time);
	let record: { name: string; max: number; previous: number; day: string } | null = null;
	for (const w of recent) {
		for (const [id, top] of topSets(w, templates)) {
			const before = best.get(id);
			const name = templates.get(id)?.title;
			if (before !== undefined && name && lb(top) > lb(before)) {
				const r = { name, max: lb(top), previous: lb(before), day: localDate(w.start_time) };
				// Oldest first: a later day replaces; the same day, the bigger gain.
				if (!record || r.day > record.day || r.max - r.previous > record.max - record.previous) record = r;
			}
			if (before === undefined || top > before) best.set(id, top);
		}
	}
	return record;
}

/** Each weighted lift's best estimated max (kg) over every work set before `start`, by template. */
async function bestsBefore(db: DB, start: string) {
	const { results } = await db
		.prepare(
			`SELECT s.exercise_template_id AS id, MAX(s.weight_kg * (1 + s.reps / 30.0)) AS best
			 FROM hevy_sets s JOIN hevy_workouts w ON w.id = s.workout_id
			 WHERE s.set_type IS NOT 'warmup' AND s.weight_kg > 0 AND s.reps BETWEEN 1 AND ?2 AND w.start_time < ?1
			 GROUP BY s.exercise_template_id`,
		)
		.bind(start, MAX_REPS)
		.all<{ id: string; best: number }>();
	return new Map(results.map((r) => [r.id, r.best]));
}

/** Each weighted lift's best estimated max (kg) in one workout, by template. */
function topSets(w: HevyWorkout, templates: Map<string, HevyTemplate>) {
	const tops = new Map<string, number>();
	for (const e of w.exercises ?? []) {
		if (templates.get(e.exercise_template_id)?.type !== "weight_reps") continue;
		for (const set of e.sets ?? []) {
			const kg = set.weight_kg ?? 0;
			const reps = set.reps ?? 0;
			if (set.type === "warmup" || kg <= 0 || reps < 1 || reps > MAX_REPS) continue;
			tops.set(e.exercise_template_id, Math.max(tops.get(e.exercise_template_id) ?? 0, estimatedMax(kg, reps)));
		}
	}
	return tops;
}

const LB_PER_KG = 2.20462;
const lb = (kg: number) => Math.round(kg * LB_PER_KG);
/** Sets of more reps than this say little about a max, so `progress` skips them. */
const MAX_REPS = 12;
/** The only shorthand `progress` expands; every other name is matched against his own lifts. */
const SHORTHAND: Record<string, string> = { ohp: "overhead press", rdl: "romanian deadlift" };
/** "Squat (Barbell)" → "squat". */
const bare = (title: string) => title.toLowerCase().replace(/\s*\(.*\)$/, "");

/** Weighted lifts over the last `weeks` calendar weeks, through today if
 *  he's trained today, else yesterday: each week's best estimated max
 *  (Epley, sets of up to MAX_REPS), the heaviest set by it, and the change
 *  from the first week to the last, in whole lb. Without `exercise`, the
 *  `limit` trained the most weeks (then most recently). `exercise` picks one
 *  of the lifts he did in the window: its title, with or without its
 *  "(Barbell)", else the first whose title has the name's words, whole
 *  ("squat": Landmine Squat), in that order; "ohp" and "rdl" are spelled
 *  out first. A name that matches none comes back as `unknown`. Before the
 *  first sync, `from` and `through` are null. */
export async function hevyProgress(db: DB, input: { exercise?: unknown; weeks?: unknown; limit?: unknown }, ctx: Ctx) {
	const asked = typeof input.exercise === "string" ? input.exercise.trim() : "";
	if ((input.exercise !== undefined && typeof input.exercise !== "string") || asked.length > 100)
		throw new BadInput("exercise is an exercise's name");
	const n = wholeNumber(input.weeks, "weeks", { min: 4, max: 52, dflt: 26 });
	const limit = wholeNumber(input.limit, "limit", { max: 6, dflt: 4 });
	if (!(await synced(db))) return { from: null, through: null, exercises: [] };
	const today = dayOf(ctx.now);
	const workouts = (await loadWorkouts(db, addDays(mondayOf(lastDay(today)), -(n - 1) * WEEK_DAYS))).filter(
		(w) => Date.parse(w.start_time) / 1000 <= ctx.now,
	);
	const through = workouts.some((w) => localDate(w.start_time) === today) ? today : lastDay(today);
	const from = addDays(mondayOf(through), -(n - 1) * WEEK_DAYS);
	const templates = await loadTemplates(db);
	const all = lifted();
	if (!asked) return { from, through, exercises: all.slice(0, limit) };
	const q = asked.toLowerCase();
	const want = SHORTHAND[q] ?? q;
	const words = bare(want).split(/\s+/).map((w) => new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`));
	const one = all.find((e) => [e.name.toLowerCase(), bare(e.name)].includes(want)) ?? all.find((e) => words.every((w) => w.test(e.name.toLowerCase())));
	return one ? { from, through, exercises: [one] } : { from, through, exercises: [], unknown: asked };

	/** Each weighted lift's weeks, best set and change in the window, most weeks first, then the most recent. */
	function lifted() {
		const lifts = new Map<string, { weeks: Map<string, number>; best: { e1rm: number; kg: number; reps: number; day: string } }>();
		// Oldest first: weeks in order, and the first of equal bests kept.
		for (const w of [...workouts].reverse()) {
			const day = localDate(w.start_time);
			if (day < from || day > through) continue;
			for (const e of w.exercises ?? []) {
				const id = e.exercise_template_id;
				if (templates.get(id)?.type !== "weight_reps") continue;
				for (const s of e.sets ?? []) {
					const kg = s.weight_kg ?? 0;
					const reps = s.reps ?? 0;
					if (s.type === "warmup" || kg <= 0 || reps < 1 || reps > MAX_REPS) continue;
					const e1rm = estimatedMax(kg, reps);
					const lift = lifts.get(id) ?? { weeks: new Map(), best: { e1rm, kg, reps, day } };
					const week = mondayOf(day);
					lift.weeks.set(week, Math.max(lift.weeks.get(week) ?? 0, e1rm));
					if (e1rm > lift.best.e1rm) lift.best = { e1rm, kg, reps, day };
					lifts.set(id, lift);
				}
			}
		}
		return [...lifts]
			.map(([id, lift]) => {
				const t = templates.get(id)!;
				const weeks = [...lift.weeks].map(([from, kg]) => ({ from, max: lb(kg) }));
				return {
					name: t.title ?? "",
					primary: t.primary_muscle_group ?? "other",
					secondary: t.secondary_muscle_groups ?? [],
					unit: "lb" as const,
					weeks,
					best: { weight: lb(lift.best.kg), reps: lift.best.reps, day: lift.best.day },
					gain: weeks.at(-1)!.max - weeks[0]!.max,
				};
			})
			.sort((a, b) => b.weeks.length - a.weeks.length || b.weeks.at(-1)!.from.localeCompare(a.weeks.at(-1)!.from) || a.name.localeCompare(b.name));
	}
}

/** How fresh the data is: workouts held, the first one's month, the last run. */
export async function hevyStatus(db: DB) {
	const held = await db.prepare("SELECT COUNT(*) AS n, MIN(start_time) AS first FROM hevy_workouts").first<{ n: number; first: string | null }>();
	const run = await db
		.prepare("SELECT started_at, ok, error FROM runs WHERE source = 'hevy' ORDER BY id DESC LIMIT 1")
		.first<{ started_at: number; ok: number | null; error: string | null }>();
	const hook = await db.prepare("SELECT value FROM hevy_state WHERE key = 'webhook_at'").first<{ value: string }>();
	return {
		workouts: held?.n ?? 0,
		firstMonth: held?.first ? localDate(held.first).slice(0, 7) : null,
		lastRun: run ? { at: new Date(run.started_at * 1000).toISOString(), ok: run.ok === 1, error: run.error } : null,
		webhookAt: hook?.value ? new Date(Number(hook.value) * 1000).toISOString() : null,
	};
}
