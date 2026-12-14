// The Hevy tools: narrow, capped reads for the chat and the MCP server. PUBLIC,
// like the card: aggregates by week or by muscle group, dates only, and only
// through yesterday (the card's last day), so nothing says he's at the gym
// today. No sets, weights, titles, ids or times of day. The clock is ctx.now.

import { addDays, mondayOf } from "@whois/domain/time";
import { dayEfforts, exerciseBests, lastDay, localDate, muscleHeat, PLANNED_DAYS, WEEK_DAYS } from "./rules";
import type { DB } from "../db";
import { type Ctx, wholeNumber } from "../source";
import { dayOf } from "./collect";
import { loadHistory, loadTemplates, loadWorkouts } from "./read";

const round = (n: number, places: number) => Math.round(n * 10 ** places) / 10 ** places;
const weekday = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay();
const PLAN = "Tuesday to Saturday";
const synced = async (db: DB) => !!(await db.prepare("SELECT 1 FROM hevy_state WHERE key = 'synced_at'").first());

/** Calendar weeks, Monday to Sunday, oldest first: days trained, workouts,
 *  work sets, effort (the card's measure) and planned days hit. Before the
 *  first sync, `through` is null and there are no weeks. */
export async function hevyWeeks(db: DB, input: { weeks?: unknown }, ctx: Ctx) {
	const n = wholeNumber(input.weeks, "weeks", { max: 26, dflt: 8 });
	if (!(await synced(db))) return { through: null, plan: PLAN, weeks: [] };
	const last = lastDay(dayOf(ctx.now));
	const first = addDays(mondayOf(last), -(n - 1) * WEEK_DAYS);
	const workouts = (await loadWorkouts(db, first)).filter((w) => localDate(w.start_time) <= last);
	const efforts: Record<string, number> = dayEfforts(workouts, await loadTemplates(db), exerciseBests(await loadHistory(db), workouts));
	const byDate = new Map<string, { workouts: number; sets: number }>();
	for (const w of workouts) {
		const d = byDate.get(localDate(w.start_time)) ?? { workouts: 0, sets: 0 };
		d.workouts++;
		d.sets += (w.exercises ?? []).flatMap((e) => e.sets ?? []).filter((s) => s.type !== "warmup").length;
		byDate.set(localDate(w.start_time), d);
	}
	const weeks = Array.from({ length: n }, (_, i) => {
		const from = addDays(first, i * WEEK_DAYS);
		const days = Array.from({ length: WEEK_DAYS }, (_, k) => addDays(from, k)).filter((d) => d <= last);
		const planned = days.filter((d) => PLANNED_DAYS.includes(weekday(d)));
		return {
			from,
			through: addDays(from, WEEK_DAYS - 1),
			daysElapsed: days.length,
			daysTrained: days.filter((d) => byDate.has(d)).length,
			workouts: days.reduce((s, d) => s + (byDate.get(d)?.workouts ?? 0), 0),
			workSets: days.reduce((s, d) => s + (byDate.get(d)?.sets ?? 0), 0),
			effort: round(days.reduce((s, d) => s + (efforts[d] ?? 0), 0), 1),
			plannedDays: planned.length,
			plannedDaysHit: planned.filter((d) => (efforts[d] ?? 0) > 0).length,
		};
	});
	return { through: last, plan: PLAN, weeks };
}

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

/** How fresh the data is: workouts held, the first one's month, the last run. */
export async function hevyStatus(db: DB) {
	const held = await db.prepare("SELECT COUNT(*) AS n, MIN(start_time) AS first FROM hevy_workouts").first<{ n: number; first: string | null }>();
	const run = await db
		.prepare("SELECT started_at, ok, error FROM runs WHERE source = 'hevy' ORDER BY id DESC LIMIT 1")
		.first<{ started_at: number; ok: number | null; error: string | null }>();
	return {
		workouts: held?.n ?? 0,
		firstMonth: held?.first ? localDate(held.first).slice(0, 7) : null,
		lastRun: run ? { at: new Date(run.started_at * 1000).toISOString(), ok: run.ok === 1, error: run.error } : null,
	};
}
