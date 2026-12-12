// The Hevy tools: narrow, capped reads for the chat and the MCP server. PUBLIC,
// like the card: aggregates by week or by muscle group, dates only, and only
// through yesterday (the card's last day), so nothing says he's at the gym
// today. No sets, weights, titles, ids or times of day.

import {
	addDays,
	dayEfforts,
	exerciseBests,
	lastDay,
	localDate,
	muscleHeat,
	PLANNED_DAYS,
	WEEK_DAYS,
	weekStart,
} from "../../../tools/hevy/lib.mjs";
import type { DB } from "../db";
import { BadInput } from "../source";
import { dayOf } from "./collect";
import { loadHistory, loadTemplates, loadWorkouts } from "./read";

export { BadInput };

/** A whole number from `min` to `max` (strings over GET), or `dflt`. */
const int = (name: string, n: unknown, min: number, max: number, dflt: number) => {
	const v = n === undefined ? dflt : Number(n);
	if (!Number.isInteger(v) || v < min || v > max) throw new BadInput(`${name} is a whole number from ${min} to ${max}`);
	return v;
};

const round = (n: number, places: number) => Math.round(n * 10 ** places) / 10 ** places;
const weekday = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay();

/** Calendar weeks, Monday to Sunday, oldest first: days trained, workouts,
 *  work sets, effort (the card's measure) and planned days hit. */
export async function trainingWeeks(db: DB, input: { weeks?: unknown }, now = Math.floor(Date.now() / 1000)) {
	const n = int("weeks", input.weeks, 1, 26, 8);
	const last = lastDay(dayOf(now));
	const first = addDays(weekStart(last), -(n - 1) * WEEK_DAYS);
	const workouts = (await loadWorkouts(db, first)).filter((w) => localDate(w.start_time) <= last);
	const efforts: Record<string, number> = dayEfforts(workouts, await loadTemplates(db), exerciseBests(await loadHistory(db), workouts)) as Record<string, number>;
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
			to: addDays(from, WEEK_DAYS - 1),
			daysElapsed: days.length,
			daysTrained: days.filter((d) => byDate.has(d)).length,
			workouts: days.reduce((s, d) => s + (byDate.get(d)?.workouts ?? 0), 0),
			workSets: days.reduce((s, d) => s + (byDate.get(d)?.sets ?? 0), 0),
			effort: round(days.reduce((s, d) => s + (efforts[d] ?? 0), 0), 1),
			plannedDays: planned.length,
			plannedDaysHit: planned.filter((d) => (efforts[d] ?? 0) > 0).length,
		};
	});
	return { through: last, plan: "Tuesday to Saturday", weeks };
}

/** Work sets per Hevy muscle group over the last `days` days: a full set to
 *  an exercise's primary group, half to each secondary (lib.mjs credit). */
export async function muscleFocus(db: DB, input: { days?: unknown }, now = Math.floor(Date.now() / 1000)) {
	const days = int("days", input.days, 7, 90, 28);
	const last = lastDay(dayOf(now));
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
