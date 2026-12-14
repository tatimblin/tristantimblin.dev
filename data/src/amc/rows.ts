// amc.json's movies and amc-films.json's entries as D1 rows and back
// (data/migrations/0006_amc.sql), and the SQL that reads and writes them.
// Used by collect, import and snapshot.
//
// Statements are { sql, params }, every param a string: rows go in as one
// JSON array per statement (json_each), which keeps clear of D1's 100 bound
// parameters.

import { chunks } from "../db";

/** Rows per JSON parameter. A row with its raw visit is well under 1 KB. */
export const CHUNK = 100;

/** One of amc.json's movies, keys in the order the file has them. */
export interface Movie {
	id: string | null;
	name: string;
	poster: string | null;
	theatre: string | null;
	date: string;
	time: string | null;
	day: string;
	iso: string;
	start: string | null;
	upcoming?: true;
}

/** One of amc-films.json's entries; a hand-added field rides along in `extra`. */
export interface FilmEntry {
	title?: string;
	imdb_id?: string | null;
	primary_genre?: string;
	amc_id?: string;
	poster?: string;
	tmdb_id?: number;
	/** null set by hand opts the film out of TMDB. */
	tmdb_poster?: string | null;
	tmdb_checked?: string;
	[field: string]: unknown;
}

export type Films = Record<string, FilmEntry>;

export interface Sql {
	sql: string;
	params: string[];
}

// The rows: types, not interfaces, since importSQL reads them as plain records.
export type OrderRow = {
	seq: number;
	name: string;
	theatre: string | null;
	iso: string;
	start: string | null;
	date: string;
	time: string | null;
	day: string;
	upcoming: 0 | 1;
	amc_id: string | null;
	poster: string | null;
	raw: string | null;
};

export type FilmRow = {
	key: string;
	title: string | null;
	imdb_id: string | null;
	primary_genre: string | null;
	amc_id: string | null;
	poster: string | null;
	tmdb_id: number | null;
	tmdb_poster: string | null;
	tmdb_opt_out: 0 | 1;
	tmdb_checked: string | null;
	extra: string | null;
};

const ORDER_COLS = ["seq", "name", "theatre", "iso", "start", "date", "time", "day", "upcoming", "amc_id", "poster", "raw"] as const;
const FILM_COLS = ["key", "title", "imdb_id", "primary_genre", "amc_id", "poster", "tmdb_id", "tmdb_poster", "tmdb_opt_out", "tmdb_checked", "extra"] as const;

export const SELECT_ORDERS = `SELECT ${ORDER_COLS.filter((c) => c !== "raw").join(", ")} FROM amc_orders ORDER BY seq`;
export const SELECT_UPDATED = "SELECT value FROM amc_state WHERE key = 'updated'";
export const SELECT_FILMS = `SELECT ${FILM_COLS.join(", ")} FROM amc_films`;

const fromJson = (cols: readonly string[]) => cols.map((c) => `json_extract(value, '$.${c}')`).join(", ");

/** One amc.json movie (and its Cinemoo visit, private) as an amc_orders row. */
export function orderRow(movie: Movie, seq: number, raw: unknown = null): OrderRow {
	return {
		seq,
		name: movie.name,
		theatre: movie.theatre ?? null,
		iso: movie.iso,
		start: movie.start ?? null,
		date: movie.date,
		time: movie.time ?? null,
		day: movie.day,
		upcoming: movie.upcoming ? 1 : 0,
		amc_id: movie.id == null ? null : String(movie.id),
		poster: movie.poster ?? null,
		raw: raw == null ? null : JSON.stringify(raw),
	};
}

/** An amc_orders row (as SELECT_ORDERS reads it) back as amc.json's movie. */
export function movieFromRow(r: Omit<OrderRow, "raw">): Movie {
	return {
		id: r.amc_id ?? null,
		name: r.name,
		poster: r.poster ?? null,
		theatre: r.theatre ?? null,
		date: r.date,
		time: r.time ?? null,
		day: r.day,
		iso: r.iso,
		start: r.start ?? null,
		...(r.upcoming ? { upcoming: true as const } : {}),
	};
}

const KNOWN = new Set(["title", "imdb_id", "primary_genre", "amc_id", "poster", "tmdb_id", "tmdb_poster", "tmdb_checked"]);

/** One amc-films.json entry as an amc_films row. */
export function filmRow(key: string, e: FilmEntry): FilmRow {
	const extra = Object.fromEntries(Object.entries(e ?? {}).filter(([k]) => !KNOWN.has(k)));
	return {
		key,
		title: e.title ?? null,
		imdb_id: e.imdb_id ?? null,
		primary_genre: e.primary_genre ?? null,
		amc_id: e.amc_id == null ? null : String(e.amc_id),
		poster: e.poster ?? null,
		tmdb_id: e.tmdb_id ?? null,
		tmdb_poster: e.tmdb_poster ?? null,
		tmdb_opt_out: "tmdb_poster" in e && e.tmdb_poster == null ? 1 : 0,
		tmdb_checked: e.tmdb_checked ?? null,
		extra: Object.keys(extra).length ? JSON.stringify(extra) : null,
	};
}

/** An amc_films row back as its entry: a NULL is a key it doesn't have, but
 *  imdb_id, which enrich always writes (null for no match). */
export function filmFromRow(r: FilmRow): FilmEntry {
	const e: FilmEntry = {};
	if (r.title != null) e.title = r.title;
	e.imdb_id = r.imdb_id ?? null;
	if (r.primary_genre != null) e.primary_genre = r.primary_genre;
	if (r.amc_id != null) e.amc_id = r.amc_id;
	if (r.poster != null) e.poster = r.poster;
	if (r.tmdb_id != null) e.tmdb_id = Number(r.tmdb_id);
	if (r.tmdb_poster != null) e.tmdb_poster = r.tmdb_poster;
	else if (r.tmdb_opt_out) e.tmdb_poster = null;
	if (r.tmdb_checked != null) e.tmdb_checked = r.tmdb_checked;
	return r.extra ? { ...e, ...(JSON.parse(r.extra) as Record<string, unknown>) } : e;
}

/** amc-films.json from every amc_films row, sorted as enrich writes it. */
export function filmsFromRows(rows: FilmRow[]): Films {
	return Object.fromEntries(rows.map((r) => [r.key, filmFromRow(r)] as const).sort(([a], [b]) => a.localeCompare(b)));
}

/** amc.json from the amc_orders rows and the 'updated' stamp. */
export const amcFromRows = (rows: Omit<OrderRow, "raw">[], updated: string | null | undefined) => ({ updated: updated ?? null, movies: rows.map(movieFromRow) });

/**
 * The statements that replace the whole history with `movies` (raws[i] the
 * Cinemoo visit of movies[i]): one batch, so a run lands all at once or not at all.
 */
export function replaceOrders(movies: Movie[], raws: unknown[] = [], updated: string): Sql[] {
	const rows = movies.map((m, i) => orderRow(m, i, raws[i]));
	return [
		{ sql: "DELETE FROM amc_orders", params: [] },
		...chunks(rows, CHUNK).map((c) => ({
			sql: `INSERT INTO amc_orders (${ORDER_COLS.join(", ")}) SELECT ${fromJson(ORDER_COLS)} FROM json_each(?1)`,
			params: [JSON.stringify(c)],
		})),
		{ sql: "INSERT OR REPLACE INTO amc_state (key, value) VALUES ('updated', ?1)", params: [String(updated)] },
	];
}

/**
 * The statements that write these films, keyed as in amc-films.json: added,
 * or replaced whole (enrich and posters hand back each entry with every field it
 * keeps). Films never deleted.
 */
export function upsertFilms(entries: Films): Sql[] {
	const rows = Object.entries(entries).map(([k, e]) => filmRow(k, e));
	const set = FILM_COLS.filter((c) => c !== "key").map((c) => `${c} = excluded.${c}`).join(", ");
	return chunks(rows, CHUNK).map((c) => ({
		// `WHERE true`: SQLite needs it to read ON CONFLICT after a SELECT.
		sql: `INSERT INTO amc_films (${FILM_COLS.join(", ")}) SELECT ${fromJson(FILM_COLS)} FROM json_each(?1) WHERE true ON CONFLICT (key) DO UPDATE SET ${set}`,
		params: [JSON.stringify(c)],
	}));
}

/** Only the entries that differ from `before`: what a run changed. */
export function changedFilms(before: Films | null | undefined, after: Films): Films {
	return Object.fromEntries(Object.entries(after).filter(([k, e]) => JSON.stringify(e) !== JSON.stringify(before?.[k])));
}
