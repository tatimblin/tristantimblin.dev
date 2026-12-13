// The hourly ListenBrainz run: count the listens after the cursor into the
// rollups.
//
// - Each page of listens is one D1 batch: the counts, the recent plays and
//   the cursor move together, so a retried run can't count a play twice.
// - Closed months and years are cut down to their top entries as the cursor
//   passes them (aggregate.ts KEEP), and plays older than 30 days leave
//   music_recent.
// - Listens imported into ListenBrainz later (old history) land behind the
//   cursor. The run notices when ListenBrainz holds more listens than it has
//   counted and rebuilds: clears the rollups and counts everything again from
//   the start, a capped number of pages per run.

import { chunks, type DB, type Statement } from "../db";
import { KEEP, local, RECENT_DAYS, rollup } from "./aggregate";
import type { Client } from "./listenbrainz";

/** Pages a run may take; each holds up to 1000 listens. */
export const MAX_PAGES = 60;
/** How many listens ListenBrainz may hold beyond what's counted before a
 *  rebuild, on top of the gap left after the last one (listens it can't
 *  read, or ones sharing a second with the cursor). */
export const REBUILD_SLACK = 20;

export interface State {
	cursor: number;
	counted: number;
	rebuilding: boolean;
	/** ListenBrainz's count minus `counted` when the last rebuild finished. */
	gap: number;
}

export interface Result {
	pages: number;
	listens: number;
	state: State;
	/** "caught-up", "more" (pages left for the next run) or "rebuild" (one started). */
	status: "caught-up" | "more" | "rebuild";
}

export async function readState(db: DB): Promise<State | null> {
	const { results } = await db.prepare("SELECT key, value FROM music_state").all<{ key: string; value: string }>();
	if (!results.length) return null;
	const v = Object.fromEntries(results.map((r) => [r.key, r.value]));
	return { cursor: Number(v.cursor ?? 0), counted: Number(v.counted ?? 0), rebuilding: v.rebuilding === "1", gap: Number(v.gap ?? 0) };
}

const saveState = (db: DB, s: State) =>
	db
		.prepare("INSERT OR REPLACE INTO music_state (key, value) SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(?1)")
		.bind(
			JSON.stringify([
				["cursor", String(s.cursor)],
				["counted", String(s.counted)],
				["rebuilding", s.rebuilding ? "1" : "0"],
				["gap", String(s.gap)],
			]),
		);

/** Clears the rollups and starts counting from the first listen. */
export async function startRebuild(db: DB, gap = 0): Promise<State> {
	const state: State = { cursor: 0, counted: 0, rebuilding: true, gap };
	await db.batch([
		db.prepare("DELETE FROM music_recent"),
		db.prepare("DELETE FROM music_counts"),
		db.prepare("DELETE FROM music_months"),
		db.prepare("DELETE FROM music_hours"),
		saveState(db, state),
	]);
	return state;
}

export async function collect(db: DB, lb: Client, now = Math.floor(Date.now() / 1000)): Promise<Result> {
	let state = (await readState(db)) ?? (await startRebuild(db));
	const held = await lb.count();
	let pages = 0;
	let listens = 0;
	let more = false;
	while (pages < MAX_PAGES) {
		const page = await lb.after(state.cursor);
		if (page.newest === null) break;
		pages++;
		listens += page.listens.length;
		const next: State = { ...state, cursor: page.newest, counted: state.counted + page.seen };
		await db.batch([...writes(db, rollup(page.listens, now), local(page.newest).month), saveState(db, next)]);
		state = next;
		if (!page.full) break;
		more = pages === MAX_PAGES;
	}
	await db.prepare("DELETE FROM music_recent WHERE listened_at < ?1").bind(now - RECENT_DAYS * 86400).run();
	if (more) return { pages, listens, state, status: "more" };
	if (state.rebuilding) {
		state = { ...state, rebuilding: false, gap: Math.max(0, held - state.counted) };
		await saveState(db, state).run();
		return { pages, listens, state, status: "caught-up" };
	}
	if (held - state.counted > state.gap + REBUILD_SLACK) {
		return { pages, listens, state: await startRebuild(db), status: "rebuild" };
	}
	return { pages, listens, state, status: "caught-up" };
}

/** The statements that add one rollup to the tables, then cut down every
 *  month and year before `openMonth`. */
function writes(db: DB, r: ReturnType<typeof rollup>, openMonth: string): Statement[] {
	const out: Statement[] = [];
	for (const rows of chunks(r.recent)) {
		out.push(
			db
				.prepare(
					`INSERT OR IGNORE INTO music_recent (listened_at, artist, track, album)
					 SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'), json_extract(value, '$[3]')
					 FROM json_each(?1)`,
				)
				.bind(JSON.stringify(rows.map((l) => [l.at, l.artist, l.track, l.album ?? null]))),
		);
	}
	for (const rows of chunks(r.counts)) {
		out.push(
			db
				.prepare(
					`INSERT INTO music_counts (period, kind, key, name, artist, plays, first_at, last_at)
					 SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'), json_extract(value, '$[3]'),
					        json_extract(value, '$[4]'), json_extract(value, '$[5]'), json_extract(value, '$[6]'), json_extract(value, '$[7]')
					 FROM json_each(?1) WHERE true
					 ON CONFLICT (period, kind, key) DO UPDATE SET
					   plays = plays + excluded.plays,
					   first_at = min(first_at, excluded.first_at),
					   name = CASE WHEN excluded.last_at >= last_at THEN excluded.name ELSE name END,
					   artist = CASE WHEN excluded.last_at >= last_at THEN excluded.artist ELSE artist END,
					   last_at = max(last_at, excluded.last_at)`,
				)
				.bind(JSON.stringify(rows.map((c) => [c.period, c.kind, c.key, c.name, c.artist, c.plays, c.first, c.last]))),
		);
	}
	const months = [...r.months];
	if (months.length) {
		out.push(
			db
				.prepare(
					`INSERT INTO music_months (month, plays) SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(?1) WHERE true
					 ON CONFLICT (month) DO UPDATE SET plays = plays + excluded.plays`,
				)
				.bind(JSON.stringify(months)),
			// Distinct artists, counted before the month is cut down.
			db
				.prepare(
					`UPDATE music_months SET artists = (SELECT COUNT(*) FROM music_counts WHERE period = music_months.month AND kind = 'artist')
					 WHERE month IN (SELECT value FROM json_each(?1))`,
				)
				.bind(JSON.stringify(months.map(([m]) => m))),
		);
	}
	const hours = [...r.hours].map(([k, n]) => [...k.split(":").map(Number), n]);
	if (hours.length) {
		out.push(
			db
				.prepare(
					`INSERT INTO music_hours (dow, hour, plays) SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]') FROM json_each(?1) WHERE true
					 ON CONFLICT (dow, hour) DO UPDATE SET plays = plays + excluded.plays`,
				)
				.bind(JSON.stringify(hours)),
		);
	}
	const trim = (where: string, keep: number, ...binds: unknown[]) =>
		db
			.prepare(
				`DELETE FROM music_counts WHERE rowid IN (
				   SELECT rowid FROM (
				     SELECT rowid, ROW_NUMBER() OVER (PARTITION BY period, kind ORDER BY plays DESC, last_at DESC) AS rank
				     FROM music_counts WHERE ${where}
				   ) WHERE rank > ${keep})`,
			)
			.bind(...binds);
	out.push(
		trim("length(period) = 7 AND period < ?1", KEEP.month, openMonth),
		trim("length(period) = 4 AND period < ?1", KEEP.year, openMonth.slice(0, 4)),
		trim("period = 'all' AND kind != 'artist'", KEEP.allTracks),
	);
	return out;
}
