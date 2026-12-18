// Hevy is webhook-only: Hevy calls on every saved workout with its id, and
// collectOne stores that workout. Nothing reads Hevy on a schedule; edits and
// deletions after the save aren't followed (the owner's call). A backfill
// (data/scripts/hevy-backfill.ts) posts every stored id to the same webhook,
// as if it had always run.
//
// - The workout as GET /v1/workouts/{id} answers it goes in
//   hevy_workouts.json, and its sets in hevy_sets, replaced whole: Hevy may
//   send an id twice.
// - A template D1 doesn't hold (muscle groups and type, which effort and heat
//   need) is filled from the bulk /exercise_templates list, a page of 100 at
//   a time, until every one is found; every template on a page read is kept,
//   so later workouts rarely need a request. One Hevy no longer lists (a
//   deleted custom exercise) stays unknown, and its sets count for nothing.
// - The username and profile URL (the card links to them) are read once.
// - Everything a delivery writes is one D1 batch: all of it or none.

import { localDate } from "./rules";
import { chunks, type DB, type Statement } from "../db";
import { type Client, type HevyTemplate, type HevyWorkout, TEMPLATE_PAGE_SIZE } from "./api";

/** "YYYY-MM-DD" in Pacific time, the day the card is built on. */
export const dayOf = (now: number) => localDate(new Date(now * 1000).toISOString());

/** Templates from the bulk list, page by page, until every id in `wanted` is
 *  on a page read or the pages run out. */
async function templatesFor(hevy: Client, wanted: Set<string>) {
	const out: HevyTemplate[] = [];
	const left = new Set(wanted);
	for (let page = 1; left.size; page++) {
		const body = await hevy.get<{ page_count?: number; exercise_templates?: HevyTemplate[] }>(`/exercise_templates?page=${page}&pageSize=${TEMPLATE_PAGE_SIZE}`, {});
		for (const t of body.exercise_templates ?? []) {
			out.push(t);
			left.delete(t.id);
		}
		if (!body.exercise_templates?.length || page >= (body.page_count ?? 1)) break;
	}
	return out;
}

/** A webhook's workout (Hevy calls on every save, with its id): that one
 *  workout, replaced whole, with any template D1 doesn't hold, and the
 *  delivery's time in hevy_state. Safe to repeat: Hevy may send an id twice. */
export async function collectOne(db: DB, hevy: Client, id: string, now: number) {
	const body = await hevy.get<HevyWorkout | { workout: HevyWorkout } | null>(`/workouts/${encodeURIComponent(id)}`, null);
	const w = body && "workout" in body ? body.workout : body;
	if (!w?.id) return { workouts: 0, sets: 0, templates: 0, requests: hevy.requests };
	const held = new Set((await db.prepare("SELECT id FROM hevy_templates").all<{ id: string }>()).results.map((t) => t.id));
	const wanted = new Set((w.exercises ?? []).map((e) => e.exercise_template_id).filter((t) => !held.has(t)));
	const templates = wanted.size ? await templatesFor(hevy, wanted) : [];
	const state: [string, string][] = [
		["synced_at", String(now)],
		["webhook_at", String(now)],
	];
	if (!(await db.prepare("SELECT 1 FROM hevy_state WHERE key = 'username'").first())) {
		const { data: user } = await hevy.get<{ data: { username: string; url: string } }>("/user/info");
		state.push(["username", user.username], ["profile_url", user.url]);
	}
	await db.batch([
		...writes(db, w, templates),
		db
			.prepare("INSERT OR REPLACE INTO hevy_state (key, value) SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(?1)")
			.bind(JSON.stringify(state)),
	]);
	return { workouts: 1, sets: setRows(w).length, templates: templates.length, requests: hevy.requests };
}

/** One row a set: [workout, exercise index, set index, template, title,
 *  superset, type, kg, reps, metres, seconds, rpe]. */
function setRows(w: HevyWorkout) {
	return (w.exercises ?? []).flatMap((e, ei) =>
		(e.sets ?? []).map((s, si) => [
			w.id,
			ei,
			si,
			e.exercise_template_id,
			e.title ?? null,
			e.superset_id ?? null,
			s.type ?? null,
			s.weight_kg ?? null,
			s.reps ?? null,
			s.distance_meters ?? null,
			s.duration_seconds ?? null,
			s.rpe ?? null,
		]),
	);
}

function writes(db: DB, w: HevyWorkout, templates: HevyTemplate[]): Statement[] {
	const out: Statement[] = [
		db.prepare("DELETE FROM hevy_sets WHERE workout_id = ?1").bind(w.id),
		db
			.prepare(
				`INSERT INTO hevy_workouts (id, title, start_time, end_time, updated_at, json) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
				 ON CONFLICT (id) DO UPDATE SET title = excluded.title, start_time = excluded.start_time, end_time = excluded.end_time,
				   updated_at = excluded.updated_at, json = excluded.json`,
			)
			.bind(w.id, w.title ?? null, w.start_time, w.end_time ?? null, w.updated_at ?? null, JSON.stringify(w)),
	];
	for (const rows of chunks(setRows(w))) {
		out.push(
			db
				.prepare(
					`INSERT INTO hevy_sets (workout_id, exercise_index, set_index, exercise_template_id, exercise_title, superset_id,
					   set_type, weight_kg, reps, distance_meters, duration_seconds, rpe)
					 SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'), json_extract(value, '$[3]'),
					        json_extract(value, '$[4]'), json_extract(value, '$[5]'), json_extract(value, '$[6]'), json_extract(value, '$[7]'),
					        json_extract(value, '$[8]'), json_extract(value, '$[9]'), json_extract(value, '$[10]'), json_extract(value, '$[11]')
					 FROM json_each(?1)`,
				)
				.bind(JSON.stringify(rows)),
		);
	}
	for (const rows of chunks(templates)) {
		out.push(
			db
				.prepare(
					`INSERT OR REPLACE INTO hevy_templates (id, title, type, primary_muscle_group, secondary_muscle_groups, equipment, is_custom)
					 SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'), json_extract(value, '$[3]'),
					        json_extract(value, '$[4]'), json_extract(value, '$[5]'), json_extract(value, '$[6]')
					 FROM json_each(?1)`,
				)
				.bind(
					JSON.stringify(
						rows.map((t) => [
							t.id,
							t.title ?? null,
							t.type ?? null,
							t.primary_muscle_group ?? null,
							JSON.stringify(t.secondary_muscle_groups ?? []),
							t.equipment ?? null,
							t.is_custom === undefined ? null : t.is_custom ? 1 : 0,
						]),
					),
				),
		);
	}
	return out;
}
