// The AMC tools, for the chat and the MCP server. Only what the homepage card
// already shows (name, date, theatre, genre, IMDb id, poster, and films
// booked ahead by date): no prices, seats, times of a booking, order or AMC ids.

import { asGenre, filmKey, type Genre } from "../../../src/widgets/amc/genres";
import { filmPoster } from "../../../src/widgets/amc/poster";
import type { DB } from "../db";
import { BadInput } from "../source";

interface Seen {
	name: string;
	date: string;
	day: string;
	theatre: string | null;
	genre: Genre;
	imdb: string | null;
	/** A full https URL, picked as the card picks it (poster.ts filmPoster). */
	poster: string | null;
}

/** Today's date where the showings are: Pacific, like the tickets' dates. */
const today = (now: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date(now * 1000));

type FilmRow = { key: string; amc_id: string | null; imdb_id: string | null; primary_genre: string | null; poster: string | null; tmdb_poster: string | null };
type OrderRow = { name: string; theatre: string | null; iso: string; day: string; amc_id: string | null; poster: string | null };

/** Showings joined to their films as the widget joins them (AMC id, else
 *  filmKey), oldest first. */
async function showings(db: DB, where: string, now: number): Promise<Seen[]> {
	const [orders, films] = await Promise.all([
		db.prepare(`SELECT name, theatre, iso, day, amc_id, poster FROM amc_orders WHERE ${where} ORDER BY iso, seq`).bind(today(now)).all<OrderRow>(),
		db.prepare("SELECT key, amc_id, imdb_id, primary_genre, poster, tmdb_poster FROM amc_films").all<FilmRow>(),
	]);
	const byKey = new Map(films.results.map((f) => [f.key, f]));
	const byAmc = new Map(films.results.filter((f) => f.amc_id).map((f) => [f.amc_id!, f]));
	return orders.results.map((o) => {
		const f = (o.amc_id ? byAmc.get(o.amc_id) : undefined) ?? byKey.get(filmKey(o.name));
		return {
			name: o.name,
			date: o.iso,
			day: o.day,
			theatre: o.theatre,
			genre: asGenre(f?.primary_genre),
			imdb: f?.imdb_id ?? null,
			poster: filmPoster(f ?? {}, o.poster),
		};
	});
}

/** Every showing already seen, oldest first. */
const seen = (db: DB, now: number) => showings(db, "upcoming = 0 AND iso <= ?1", now);

const whole = (n: unknown, max: number, dflt: number, name: string) => {
	const v = n === undefined || n === "" ? dflt : Number(n);
	if (!Number.isInteger(v) || v < 1) throw new BadInput(`${name} must be a positive whole number`);
	return Math.min(v, max);
};

/** The latest films seen, newest first. */
export async function recentFilms(db: DB, input: { limit?: unknown }, now = Math.floor(Date.now() / 1000)) {
	const limit = whole(input.limit, 25, 10, "limit");
	const all = await seen(db, now);
	return { total: all.length, films: all.slice(-limit).reverse() };
}

/** Films booked for today or later, soonest first: no theatre, time, seats
 *  or ids. */
export async function upcomingFilms(db: DB, now = Math.floor(Date.now() / 1000)) {
	const booked = await showings(db, "iso >= ?1", now);
	return { films: booked.map(({ name, date, day, genre, imdb, poster }) => ({ name, date, day, genre, imdb, poster })) };
}

const BY = ["genre", "theatre", "month", "year"] as const;
type By = (typeof BY)[number];

/** Films seen per genre, theatre, month or year; optionally within one year. */
export async function filmCounts(db: DB, input: { by?: unknown; year?: unknown }, now = Math.floor(Date.now() / 1000)) {
	const by = (input.by ?? "genre") as By;
	if (!BY.includes(by)) throw new BadInput('by is "genre", "theatre", "month" or "year"');
	const year = input.year === undefined || input.year === "" ? null : String(input.year);
	if (year !== null && !/^(19|20)\d{2}$/.test(year)) throw new BadInput("year is a year, like 2025");
	const films = (await seen(db, now)).filter((f) => year === null || f.date.startsWith(year));
	const counts = new Map<string, number>();
	for (const f of films) {
		const k = by === "genre" ? f.genre : by === "theatre" ? (f.theatre ?? "Unknown") : f.date.slice(0, by === "month" ? 7 : 4);
		counts.set(k, (counts.get(k) ?? 0) + 1);
	}
	const rows = [...counts].map(([key, n]) => ({ key, films: n }));
	// Months and years in order; genres and theatres most first.
	rows.sort(by === "month" || by === "year" ? (a, b) => a.key.localeCompare(b.key) : (a, b) => b.films - a.films || a.key.localeCompare(b.key));
	return { by, year, total: films.length, counts: rows };
}

/** One film's showings, by name (case and punctuation aside, or a part). */
export async function filmShowings(db: DB, input: { name?: unknown }, now = Math.floor(Date.now() / 1000)) {
	const raw = typeof input.name === "string" ? input.name.trim() : "";
	if (!raw || raw.length > 120) throw new BadInput('name is a film, like "Dune: Part Two"');
	const want = filmKey(raw);
	if (!want) throw new BadInput("name needs a letter or a digit");
	const all = await seen(db, now);
	const exact = all.filter((f) => filmKey(f.name) === want);
	const hits = exact.length ? exact : all.filter((f) => filmKey(f.name).includes(want));
	const names = [...new Set(hits.map((f) => f.name))];
	if (!hits.length) return { name: raw, found: false as const };
	if (!exact.length && names.length > 1) return { name: raw, found: false as const, candidates: names.slice(0, 10) };
	const f = hits[0]!;
	return { name: f.name, found: true as const, genre: f.genre, imdb: f.imdb, showings: hits.slice(-20).map(({ date, day, theatre }) => ({ date, day, theatre })) };
}
