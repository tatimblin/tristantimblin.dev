// D1's rows back into the shapes rules.ts takes (Hevy's own), so
// the snapshot and the tools run the same pure code the nightly Action did.

import { addDays } from "@whois/domain/time";
import { localDate, summarise, windowStart } from "./rules";
import type { DB } from "../db";
import type { HevySet, HevyTemplate, HevyWorkout } from "./api";
import { dayOf } from "./collect";

/** Workouts dated `since` or later (Pacific), newest first, with their sets in order. */
export async function loadWorkouts(db: DB, since: string): Promise<HevyWorkout[]> {
	// Start times are UTC; a day early covers every Pacific day from `since`.
	const { results } = await db
		.prepare(
			`SELECT w.id, w.start_time, s.exercise_index, s.exercise_template_id, s.set_type, s.weight_kg, s.reps, s.distance_meters, s.duration_seconds
			 FROM hevy_workouts w LEFT JOIN hevy_sets s ON s.workout_id = w.id
			 WHERE w.start_time >= ?1
			 ORDER BY w.start_time DESC, w.id, s.exercise_index, s.set_index`,
		)
		.bind(addDays(since, -1))
		.all<{ id: string; start_time: string; exercise_index: number | null; exercise_template_id: string | null } & Row>();
	const out: HevyWorkout[] = [];
	for (const r of results) {
		let w = out.at(-1);
		if (w?.id !== r.id) {
			if (localDate(r.start_time) < since) continue;
			out.push((w = { id: r.id, start_time: r.start_time, exercises: [] }));
		}
		if (r.exercise_index === null || r.exercise_template_id === null) continue;
		let e = w.exercises!.at(-1);
		if (!e || e.index !== r.exercise_index) w.exercises!.push((e = { index: r.exercise_index, exercise_template_id: r.exercise_template_id, sets: [] }));
		e.sets!.push(set(r));
	}
	return out;
}

interface Row {
	set_type: string | null;
	weight_kg: number | null;
	reps: number | null;
	distance_meters: number | null;
	duration_seconds: number | null;
}

const set = (r: Row): HevySet => ({
	type: r.set_type,
	weight_kg: r.weight_kg,
	reps: r.reps,
	distance_meters: r.distance_meters,
	duration_seconds: r.duration_seconds,
});

/** Every template D1 holds, by id. */
export async function loadTemplates(db: DB): Promise<Map<string, HevyTemplate>> {
	const { results } = await db
		.prepare("SELECT id, title, type, primary_muscle_group, secondary_muscle_groups FROM hevy_templates")
		.all<{ id: string; title: string; type: string; primary_muscle_group: string; secondary_muscle_groups: string }>();
	return new Map(results.map((t) => [t.id, { ...t, secondary_muscle_groups: JSON.parse(t.secondary_muscle_groups) as string[] }]));
}

/** Every work set ever, by template: what /exercise_history answered, for
 *  each exercise's all-time bests (rules.ts exerciseBests). */
export async function loadHistory(db: DB): Promise<Map<string, HevySet[]>> {
	const { results } = await db
		.prepare(
			`SELECT exercise_template_id AS id, set_type, weight_kg, reps, distance_meters, duration_seconds
			 FROM hevy_sets WHERE set_type IS NOT 'warmup'`,
		)
		.all<{ id: string } & Row>();
	const out = new Map<string, HevySet[]>();
	for (const r of results) {
		const sets = out.get(r.id) ?? [];
		sets.push(set(r));
		out.set(r.id, sets);
	}
	return out;
}

/** The card's JSON, src/2026/data/hevy.json: rules.ts summarise() over D1. */
export async function snapshot(db: DB, now: number) {
	const today = dayOf(now);
	const state = await db.prepare("SELECT key, value FROM hevy_state").all<{ key: string; value: string }>();
	const v = Object.fromEntries(state.results.map((r) => [r.key, r.value]));
	if (!v.username) throw new Error("no Hevy sync yet");
	return summarise({
		workouts: await loadWorkouts(db, windowStart(today)),
		templates: await loadTemplates(db),
		today,
		user: { username: v.username, url: v.profile_url },
		history: await loadHistory(db),
	});
}
