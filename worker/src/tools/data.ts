// The Data Worker's tools (data/, `tristantimblin-data`) as RPC sources
// (core/source.ts), each with a zod schema for what it answers: the Data
// Worker is its own deploy, so its shapes are checked at the edge, and a
// field it drops fails the call (the capability says it can't reach it)
// rather than a card. The tools themselves live in data/src/<source>/tools.ts;
// this file only names them and reads their answers.
//
// Every Data Worker tool is public: aggregates, public repositories by name,
// a private one never named (data/README.md).

import { z } from "zod";
import { defineRpc } from "../core/source";
import { isHttpsUrl } from "../core/url";

const IsoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Answers are reused for five minutes: the jobs behind them run hourly
 *  (music) or daily (hevy, github). */
const TTL = 300;

// HEVY ---------------------------------------------------------------------

export const HevyWeek = z.object({
	/** Monday and Sunday of the week. */
	from: IsoDay,
	to: IsoDay,
	/** Days of it through `through` (7 for a past week). */
	daysElapsed: z.number().int().min(0).max(7),
	daysTrained: z.number().int().min(0),
	workouts: z.number().int().min(0),
	workSets: z.number().int().min(0),
	effort: z.number(),
	/** Planned days (Tuesday to Saturday) among the days elapsed, and how many had a workout. */
	plannedDays: z.number().int().min(0),
	plannedDaysHit: z.number().int().min(0),
});
export type HevyWeek = z.infer<typeof HevyWeek>;

export const HevyWeeks = z.object({
	/** The last day counted: yesterday, Pacific (nothing says he's at the gym today). */
	through: IsoDay,
	plan: z.string(),
	/** Calendar weeks, Monday to Sunday, oldest first. */
	weeks: z.array(HevyWeek),
});
export type HevyWeeks = z.infer<typeof HevyWeeks>;

/** hevy `weeks({ weeks })`: up to 26 calendar weeks through yesterday. */
export const hevyWeeks = defineRpc({ source: "hevy", tool: "weeks", ttlSeconds: TTL, parse: (raw) => HevyWeeks.parse(raw) });

// GITHUB -------------------------------------------------------------------

export const GithubContributions = z.object({
	/** The span counted: `days` days through the last day stored (the
	 *  nightly read, so today barely begun). Missing when nothing is stored. */
	from: IsoDay.optional(),
	to: IsoDay.optional(),
	/** The contribution calendar's count, private repositories included. */
	contributions: z.number().int().min(0),
	activeDays: z.number().int().min(0).optional(),
	busiestDay: z.object({ date: IsoDay, contributions: z.number().int().min(0) }).nullable().optional(),
});
export type GithubContributions = z.infer<typeof GithubContributions>;

/** github `contributions({ days })`: the calendar over the last `days` days
 *  (up to 730) through the last day stored. Only the fields read here are
 *  checked; the languages and projects pass through unread. */
export const githubContributions = defineRpc({ source: "github", tool: "contributions", ttlSeconds: TTL, parse: (raw) => GithubContributions.parse(raw) });

// BIKE ---------------------------------------------------------------------

export const BikeMonth = z.union([
	z.object({ month: z.string().regex(/^\d{4}-\d{2}$/), known: z.literal(false) }),
	z.object({
		/** "2026-11". */
		month: z.string().regex(/^\d{4}-\d{2}$/),
		known: z.literal(true),
		rides: z.number().int().min(0),
		miles: z.number().min(0),
		hours: z.number().min(0),
		/** The first day the figure covers, when it isn't the 1st: the log
		 *  began that month, or a missed night folds days before the 1st in. */
		from: IsoDay.optional(),
		/** The latest day read, on the latest month only (it's so far). */
		to: IsoDay.optional(),
	}),
]);
export type BikeMonth = z.infer<typeof BikeMonth>;

export const BikeMonths = z.object({
	months: z.number().int(),
	/** The latest day read (the ride log's last row), or null before the first. */
	through: IsoDay.nullable(),
	/** Calendar months, oldest first, the last through `through`. */
	series: z.array(BikeMonth),
});
export type BikeMonths = z.infer<typeof BikeMonths>;

/** bike `months({ months })`: rides, miles and hours per calendar month, up to 36. */
export const bikeMonths = defineRpc({ source: "bike", tool: "months", ttlSeconds: TTL, parse: (raw) => BikeMonths.parse(raw) });

// AMC ----------------------------------------------------------------------
//
// The A-List films (data/src/amc/tools.ts): `recent` the films seen, newest
// first, and `upcoming` the bookings dated today or later, soonest first.
// What the Data Worker answers is read into a film card's data (widgets/
// film.ts) HERE and only here, so a change to its shape is a change to this
// section. Its answer is assumed to be, per film:
//   { name, date: "YYYY-MM-DD", day: "Saturday", genre: "Drama",
//     imdb: "tt…" | null, poster: "https://…" | null }
// (recent's films carry theatre too, which no card shows: it's dropped).

const AmcFilm = z.object({
	name: z.string().min(1),
	date: IsoDay,
	day: z.string().min(1),
	genre: z.string().nullish(),
	imdb: z.string().nullish(),
	/** A full https URL (hand poster, else TMDB's, else AMC's), or null. */
	poster: z.string().nullish(),
});
type AmcFilm = z.infer<typeof AmcFilm>;

export const AmcRecent = z.object({ total: z.number().int().min(0), films: z.array(AmcFilm) });
export const AmcUpcoming = z.object({ films: z.array(AmcFilm) });

/** One film as its card shows it: the film's name, when, and its links. */
export interface FilmCard {
	name: string;
	date: string;
	day: string;
	genre?: string;
	poster?: string;
	href?: string;
}

/** The IMDb title page for an id ("tt0816692"); none for anything else. */
const imdbPage = (id: string | null | undefined) => (id && /^tt\d+$/.test(id) ? `https://www.imdb.com/title/${id}/` : undefined);

/** A Data Worker film as a card's data: an https poster only, an IMDb id as
 *  its page, and no genre for "Other" (the bucket for unknown). */
export function filmCard(f: AmcFilm): FilmCard {
	const href = imdbPage(f.imdb);
	return {
		name: f.name,
		date: f.date,
		day: f.day,
		...(f.genre && f.genre !== "Other" ? { genre: f.genre } : {}),
		...(isHttpsUrl(f.poster) ? { poster: f.poster } : {}),
		...(href ? { href } : {}),
	};
}

/** amc `recent({ limit })`: the films seen, newest first, as cards. */
export const amcRecent = defineRpc({
	source: "amc",
	tool: "recent",
	ttlSeconds: TTL,
	parse: (raw) => {
		const r = AmcRecent.parse(raw);
		return { total: r.total, films: r.films.map(filmCard) };
	},
});

/** amc `upcoming()`: the bookings dated today or later, soonest first, as cards. */
export const amcUpcoming = defineRpc({ source: "amc", tool: "upcoming", ttlSeconds: TTL, parse: (raw) => ({ films: AmcUpcoming.parse(raw).films.map(filmCard) }) });
