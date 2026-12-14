// The daily A-List run: one refresh grant, list_visits to the end, then the
// films' metadata, all written in one batch.
//
// - D1 is checked before the token is spent: amc_films empty means the
//   committed files were never imported, and carrying on would look every
//   film up again.
// - The rotated refresh token is in KV before any of this run's data is
//   written (cinemoo.ts); a failed KV write fails the run with nothing written.
// - Visits become amc.json's movies by visitOrders' rules (cinemoo.ts):
//   excluded, refunded, cancelled and unconfirmed visits dropped, wall-clock theatre time, `upcoming` for a booking. Each
//   movie keeps the AMC id and poster D1 has for its name. The visit is kept
//   whole in amc_orders.raw, PRIVATE (seats, prices, ids).
// - A run replaces the whole history (the visits are the whole history), and
//   one with no movies fails rather than write.
// - Films (amc_films) are added to and updated, never deleted, and only the
//   ones that changed are written, so a hand edit stays: Wikidata's IMDb id
//   and genre for a new film (enrich.ts), TMDB's poster
//   (posters.ts, TMDB_TOKEN; a miss re-asked weekly), else
//   Cinemoo's. A Wikidata or TMDB failure writes nothing for that film and is
//   retried tomorrow; it doesn't fail the run.

import type { DB } from "../db";
import type { Tokens } from "../tokens";
import { authenticate, listVisits, mcpClient, visitOrders, type Fetch } from "./cinemoo";
import { enrich, lookup } from "./enrich";
import { cinemooPosters, posters, tmdbClient } from "./posters";
import { amcFromRows, changedFilms, type FilmRow, filmsFromRows, type OrderRow, replaceOrders, SELECT_FILMS, SELECT_ORDERS, SELECT_UPDATED, upsertFilms } from "./rows";

export interface Deps {
	fetch: Fetch;
	tokens: Tokens;
	/** TMDB_TOKEN (a v4 read token or a v3 key); none skips TMDB. */
	tmdbToken?: string | null;
	/** Waits between Wikidata and TMDB requests, to be gentle on them. */
	sleep?: (ms: number) => Promise<void>;
}

export async function collect(db: DB, deps: Deps, now = Math.floor(Date.now() / 1000)) {
	const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
	const [orders, state, filmRows] = await Promise.all([
		db.prepare(SELECT_ORDERS).all<Omit<OrderRow, "raw">>(),
		db.prepare(SELECT_UPDATED).first<{ value: string }>(),
		db.prepare(SELECT_FILMS).all<FilmRow>(),
	]);
	if (!filmRows.results.length) throw new Error("amc_films is empty: import the committed files first (src/amc/import.ts).");
	const prev = amcFromRows(orders.results, state?.value);
	const before = filmsFromRows(filmRows.results);

	const auth = await authenticate(deps.fetch, deps.tokens);
	const visits = await listVisits(await mcpClient(deps.fetch, auth.accessToken));

	const known = new Map(prev.movies.map((m) => [m.name.toLowerCase(), m]));
	const date = new Date(now * 1000);
	const mapped = visitOrders(visits, known, date);
	const movies = mapped.map((o) => o.movie);
	if (!movies.length) throw new Error(`Cinemoo's ${visits.length} visits mapped to no movies: not overwriting the history.`);

	// The films: each step hands back the whole cache; only what changed is written.
	const e = await enrich(movies, before, async (m) => {
		await sleep(500);
		return lookup(m, deps.fetch);
	});
	let films = e.cache;
	let p: { found: string[]; missed: string[]; failed: string[] } | null = null;
	if (deps.tmdbToken?.trim()) {
		const client = tmdbClient(deps.tmdbToken, { fetchFn: deps.fetch, sleep });
		const get = async (path: string, params?: Record<string, string>) => {
			await sleep(60);
			return client(path, params);
		};
		const r = await posters(movies, films, get, date.toISOString().slice(0, 10));
		films = r.cache;
		p = r;
	}
	const c = cinemooPosters(films, visits);
	films = c.cache;
	const changed = changedFilms(before, films);

	const updated = date.toISOString();
	const statements = [...replaceOrders(movies, mapped.map((o) => o.raw), updated), ...upsertFilms(changed)];
	await db.batch(statements.map((s) => db.prepare(s.sql).bind(...s.params)));

	const warnings = [...e.failed, ...(p?.failed ?? [])];
	for (const w of warnings) console.warn(JSON.stringify({ event: "amc_film_lookup_failed", detail: w.slice(0, 200) }));
	return {
		visits: visits.length,
		movies: movies.length,
		upcoming: movies.filter((m) => m.upcoming).length,
		films: Object.keys(changed).length,
		added: e.added.length,
		posters: (p?.found.length ?? 0) + c.found.length,
		tmdb: p !== null,
		failed: warnings.length,
		rotated: auth.rotated,
		/** The films this run wrote, by key. */
		changed: Object.keys(changed),
	};
}
