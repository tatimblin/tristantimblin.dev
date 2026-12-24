// The AMC tools, for the chat and the MCP server. Only what the homepage card
// already shows (name, date, theatre, genre, IMDb id, poster, and films
// booked ahead by date): no prices, seats, times of a booking, order or AMC ids.

import { asGenre, filmKey, filmPoster, type Genre, titleKey, titleMatch } from "@whois/domain/amc-rules";
import { IsoDay } from "@whois/domain/schema";
import { localDate } from "@whois/domain/time";
import type { DB } from "../db";
import { BadInput, type Ctx, wholeNumber } from "../source";

interface Seen {
	name: string;
	date: string;
	day: string;
	theatre: string | null;
	genre: Genre;
	imdb: string | null;
	/** A full https URL, picked as the card picks it (@whois/domain/amc-rules filmPoster). */
	poster: string | null;
}

/** Today's date where the showings are: Pacific, like the tickets' dates. */
const today = (now: number) => localDate(new Date(now * 1000));

type FilmRow = { key: string; amc_id: string | null; imdb_id: string | null; primary_genre: string | null; poster: string | null; tmdb_poster: string | null };
type OrderRow = { name: string; theatre: string | null; iso: string; day: string; amc_id: string | null; poster: string | null };

/** Showings joined to their films as the widget joins them (AMC id, else
 *  filmKey), oldest first. */
async function showings(db: DB, where: string, now: number, ...days: string[]): Promise<Seen[]> {
	const [orders, films] = await Promise.all([
		db.prepare(`SELECT name, theatre, iso, day, amc_id, poster FROM amc_orders WHERE ${where} ORDER BY iso, seq`).bind(today(now), ...days).all<OrderRow>(),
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

/** Every showing already seen (dated before today), oldest first. Seen and
 *  booked are read from the date alone, never the stored `upcoming` flag: that
 *  is as of the last collect, and a late or failed one would drop a film. */
const seen = (db: DB, now: number) => showings(db, "iso < ?1", now);

/** The first and last a stored day can be: a span's open ends. */
const FIRST = "0000-01-01";
const LAST = "9999-12-31";

/** A day a span starts or ends on. Missing or "" is `dflt`; a day no
 *  calendar has is BadInput. */
function dayInput(v: unknown, name: string, dflt: string) {
	if (v === undefined || v === "") return dflt;
	const at = typeof v === "string" && IsoDay.safeParse(v).success ? new Date(`${v}T00:00:00Z`) : null;
	if (typeof v !== "string" || !at || Number.isNaN(at.getTime()) || at.toISOString().slice(0, 10) !== v) throw new BadInput(`${name} is a day, "YYYY-MM-DD"`);
	return v;
}

/** The latest films seen, newest first, and how many in all: over the days
 *  `from` to `to`, both counted, or the whole log. */
export async function amcRecent(db: DB, input: { limit?: unknown; from?: unknown; to?: unknown }, ctx: Ctx) {
	const limit = wholeNumber(input.limit, "limit", { max: 25, dflt: 10 });
	const from = dayInput(input.from, "from", FIRST);
	const to = dayInput(input.to, "to", LAST);
	if (from > to) throw new BadInput("from is a day no later than to");
	const all = await showings(db, "iso < ?1 AND iso >= ?2 AND iso <= ?3", ctx.now, from, to);
	return { total: all.length, films: all.slice(-limit).reverse() };
}

/** Films booked for today or later, soonest first: no theatre, time, seats
 *  or ids. */
export async function amcUpcoming(db: DB, ctx: Ctx) {
	const booked = await showings(db, "iso >= ?1", ctx.now);
	return { films: booked.map(({ name, date, day, genre, imdb, poster }) => ({ name, date, day, genre, imdb, poster })) };
}

/** One film's showings, by name: case, punctuation, a leading "The" and a
 *  trailing year aside (titleKey), else its whole words within one name
 *  ("dune" for "Dune: Part Two"). A miss is found: false with the names it
 *  might mean, the most recently seen first (none, or several). Seen only:
 *  a booking ahead is upcoming's. */
export async function amcFilm(db: DB, input: { name?: unknown }, ctx: Ctx) {
	const raw = typeof input.name === "string" ? input.name.trim() : "";
	if (!raw || raw.length > 120) throw new BadInput('name is a film, like "Dune: Part Two"');
	const want = titleKey(raw);
	if (!want) throw new BadInput("name needs a letter or a digit");
	const all = await seen(db, ctx.now);
	const exact = all.filter((f) => titleMatch(want, f.name) === "exact");
	const hits = exact.length ? exact : all.filter((f) => titleMatch(want, f.name) === "part");
	const names = [...new Set(hits.map((f) => f.name).reverse())];
	if (!exact.length && names.length !== 1) return { name: raw, found: false as const, candidates: names.slice(0, 10) };
	const f = hits.at(-1)!;
	return {
		name: f.name,
		found: true as const,
		genre: f.genre,
		imdb: f.imdb,
		poster: f.poster,
		showings: hits.slice(-20).map(({ date, day, theatre }) => ({ date, day, theatre })),
	};
}
