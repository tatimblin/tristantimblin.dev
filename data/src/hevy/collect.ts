// The daily Hevy run: every workout, set by set, into D1.
//
// - The first run (an empty table) pages through every workout Hevy holds.
// - After that a run re-reads the window the card covers (windowStart in
//   rules.ts, about 11 weeks), newest first: each workout it reads
//   has its sets replaced whole, so an edit in Hevy lands, and a workout in
//   the window Hevy no longer returns is deleted.
// - When D1 then holds a different number of workouts than Hevy counts (one
//   deleted or logged late outside the window), the run reads everything
//   again and keeps exactly what Hevy returned.
// - Each workout's exercise templates are read again with it (muscle groups
//   and type, which effort and heat need); one that 404s is a custom exercise
//   deleted since, and its row goes.
// - Everything a run writes is one D1 batch: all of it or none.

import { localDate, windowStart } from "./rules";
import { chunks, type DB, type Statement } from "../db";
import { type Client, type HevyTemplate, type HevyWorkout, inBatches, PAGE_SIZE } from "./api";

export interface Result {
	workouts: number;
	sets: number;
	deleted: number;
	templates: number;
	full: boolean;
	requests: number;
}

/** "YYYY-MM-DD" in Pacific time, the day the card is built on. */
export const dayOf = (now: number) => localDate(new Date(now * 1000).toISOString());

/** Workouts newest first, until a page reaches past `since` (all of them
 *  when it's null). */
async function workouts(hevy: Client, since: string | null) {
	const out: HevyWorkout[] = [];
	for (let page = 1; ; page++) {
		const body = await hevy.get<{ page_count: number; workouts: HevyWorkout[] }>(`/workouts?page=${page}&pageSize=${PAGE_SIZE}`);
		out.push(...body.workouts);
		const oldest = body.workouts.at(-1);
		if (page >= body.page_count || !oldest || (since && localDate(oldest.start_time) < since)) break;
	}
	return out;
}

export async function collect(db: DB, hevy: Client, now = Math.floor(Date.now() / 1000)): Promise<Result> {
	const since = windowStart(dayOf(now));
	const { results } = await db.prepare("SELECT id, start_time FROM hevy_workouts").all<{ id: string; start_time: string }>();
	const known = new Map(results.map((r) => [r.id, r.start_time]));
	/** Stored workouts dated `since` or later (all, when null) that Hevy didn't return. */
	const missing = (fresh: HevyWorkout[], since: string | null) => {
		const seen = new Set(fresh.map((w) => w.id));
		return [...known].filter(([id, start]) => !seen.has(id) && (!since || localDate(start) >= since)).map(([id]) => id);
	};
	const [{ workout_count: count }, { data: user }] = await Promise.all([
		hevy.get<{ workout_count: number }>("/workouts/count"),
		hevy.get<{ data: { username: string; url: string } }>("/user/info"),
	]);
	let full = known.size === 0;
	let fetched = await workouts(hevy, full ? null : since);
	// Stale-read guard: an account with workouts that returns none means the
	// API changed under us. Write nothing rather than empty the tables.
	if (!count || !fetched.length) throw new Error(`Hevy returned count=${count} and ${fetched.length} workouts; not writing`);

	let gone = missing(fetched, full ? null : since);
	if (!full && known.size - gone.length + fetched.filter((w) => !known.has(w.id)).length !== count) {
		full = true;
		fetched = await workouts(hevy, null);
		gone = missing(fetched, null);
	}

	const ids = [...new Set(fetched.flatMap((w) => (w.exercises ?? []).map((e) => e.exercise_template_id)))];
	const read = await inBatches(ids, async (id) => [id, await hevy.get<HevyTemplate | null>(`/exercise_templates/${id}`, null)] as const);
	const templates = read.flatMap(([, t]) => (t ? [t] : []));
	const dropped = read.flatMap(([id, t]) => (t ? [] : [id]));

	const w = writes(db, fetched, gone, templates, dropped);
	w.push(
		db
			.prepare("INSERT OR REPLACE INTO hevy_state (key, value) SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(?1)")
			.bind(
				JSON.stringify([
					["username", user.username],
					["profile_url", user.url],
					["synced_at", String(now)],
				]),
			),
	);
	await db.batch(w);
	return { workouts: fetched.length, sets: setRows(fetched).length, deleted: gone.length, templates: templates.length, full, requests: hevy.requests };
}

/** The newest workouts the light job reads: enough for a day's session or two. */
export const RECENT = 5;

/** The light job, run while he's likely at the gym: once D1 holds a workout
 *  from today it stops, without a request; else it reads Hevy's newest page
 *  and writes the workouts on it that are new or edited, each replaced whole,
 *  with any template D1 doesn't hold. Deletions and older edits wait for the
 *  morning's full read. `hevy` is made only when it's needed (the key). */
export async function collectRecent(db: DB, hevy: () => Client, now: number) {
	const today = dayOf(now);
	const { results } = await db
		.prepare("SELECT id, start_time, updated_at FROM hevy_workouts WHERE start_time >= ?1")
		.bind(new Date((now - 2 * 86400) * 1000).toISOString())
		.all<{ id: string; start_time: string; updated_at: string | null }>();
	if (results.some((w) => localDate(w.start_time) === today)) return { skipped: true, workouts: 0, sets: 0, templates: 0, requests: 0 };
	const api = hevy();
	const { workouts } = await api.get<{ workouts: HevyWorkout[] }>(`/workouts?page=1&pageSize=${RECENT}`);
	const stored = new Map((await db.prepare("SELECT id, updated_at FROM hevy_workouts").all<{ id: string; updated_at: string | null }>()).results.map((w) => [w.id, w.updated_at]));
	const fresh = workouts.filter((w) => !stored.has(w.id) || stored.get(w.id) !== (w.updated_at ?? null));
	if (!fresh.length) return { skipped: false, workouts: 0, sets: 0, templates: 0, requests: api.requests };
	const held = new Set((await db.prepare("SELECT id FROM hevy_templates").all<{ id: string }>()).results.map((t) => t.id));
	const ids = [...new Set(fresh.flatMap((w) => (w.exercises ?? []).map((e) => e.exercise_template_id)))].filter((id) => !held.has(id));
	const read = await inBatches(ids, async (id) => [id, await api.get<HevyTemplate | null>(`/exercise_templates/${id}`, null)] as const);
	const templates = read.flatMap(([, t]) => (t ? [t] : []));
	await db.batch(writes(db, fresh, [], templates, []));
	return { skipped: false, workouts: fresh.length, sets: setRows(fresh).length, templates: templates.length, requests: api.requests };
}

/** A webhook's workout (Hevy calls on every save, with its id): that one
 *  workout, replaced whole, with any template D1 doesn't hold, and the
 *  delivery's time in hevy_state. Safe to repeat: Hevy may send an id twice. */
export async function collectOne(db: DB, hevy: Client, id: string, now: number) {
	const body = await hevy.get<HevyWorkout | { workout: HevyWorkout } | null>(`/workouts/${encodeURIComponent(id)}`, null);
	const w = body && "workout" in body ? body.workout : body;
	if (!w?.id) return { workouts: 0, sets: 0, templates: 0, requests: hevy.requests };
	const held = new Set((await db.prepare("SELECT id FROM hevy_templates").all<{ id: string }>()).results.map((t) => t.id));
	const ids = [...new Set((w.exercises ?? []).map((e) => e.exercise_template_id))].filter((t) => !held.has(t));
	const read = await inBatches(ids, async (t) => [t, await hevy.get<HevyTemplate | null>(`/exercise_templates/${t}`, null)] as const);
	const templates = read.flatMap(([, t]) => (t ? [t] : []));
	await db.batch([
		...writes(db, [w], [], templates, []),
		db.prepare("INSERT OR REPLACE INTO hevy_state (key, value) VALUES ('webhook_at', ?1)").bind(String(now)),
	]);
	return { workouts: 1, sets: setRows([w]).length, templates: templates.length, requests: hevy.requests };
}

/** One row a set: [workout, exercise index, set index, template, title,
 *  superset, type, kg, reps, metres, seconds, rpe]. */
function setRows(ws: HevyWorkout[]) {
	return ws.flatMap((w) =>
		(w.exercises ?? []).flatMap((e, ei) =>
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
		),
	);
}

function writes(db: DB, ws: HevyWorkout[], gone: string[], templates: HevyTemplate[], dropped: string[]): Statement[] {
	const out: Statement[] = [];
	const ids = ws.map((w) => w.id).concat(gone);
	for (const rows of chunks(ids)) {
		out.push(db.prepare("DELETE FROM hevy_sets WHERE workout_id IN (SELECT value FROM json_each(?1))").bind(JSON.stringify(rows)));
	}
	for (const rows of chunks(gone)) {
		out.push(db.prepare("DELETE FROM hevy_workouts WHERE id IN (SELECT value FROM json_each(?1))").bind(JSON.stringify(rows)));
	}
	for (const rows of chunks(ws)) {
		out.push(
			db
				.prepare(
					`INSERT INTO hevy_workouts (id, title, start_time, end_time, updated_at)
					 SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'), json_extract(value, '$[3]'), json_extract(value, '$[4]')
					 FROM json_each(?1) WHERE true
					 ON CONFLICT (id) DO UPDATE SET title = excluded.title, start_time = excluded.start_time, end_time = excluded.end_time, updated_at = excluded.updated_at`,
				)
				.bind(JSON.stringify(rows.map((w) => [w.id, w.title ?? null, w.start_time, w.end_time ?? null, w.updated_at ?? null]))),
		);
	}
	for (const rows of chunks(setRows(ws))) {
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
	for (const rows of chunks(dropped)) {
		out.push(db.prepare("DELETE FROM hevy_templates WHERE id IN (SELECT value FROM json_each(?1))").bind(JSON.stringify(rows)));
	}
	return out;
}
