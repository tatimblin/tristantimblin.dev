// The data Worker's amc tool answers (data/src/amc/tools.ts). The /ask
// Worker parses recent and upcoming with these at its RPC edge
// (worker/src/sources/amc.ts), and the data Worker's contract test parses
// every tool's real answer with them (data/src/amc/amc.test.ts), so the two
// deploys can't drift apart unseen. An empty DB's answers parse too. The
// A-List's pure rules are amc-rules.ts, kept apart so the homepage card
// doesn't bundle zod.

import { z } from "zod";
import { IsoDay } from "./schema";

/** One showing of a film, as recent and upcoming answer it. */
export const AmcFilm = z.object({
	name: z.string().min(1),
	date: IsoDay,
	day: z.string().min(1),
	/** recent's only: no card shows it. */
	theatre: z.string().nullish(),
	genre: z.string().nullish(),
	imdb: z.string().nullish(),
	/** A full https URL (hand poster, else TMDB's, else AMC's), or null. */
	poster: z.string().nullish(),
});
export type AmcFilm = z.infer<typeof AmcFilm>;

/** `recent({ limit })`: the films seen, newest first, and how many in all. */
export const AmcRecent = z.object({ total: z.number().int().min(0), films: z.array(AmcFilm) });
/** `upcoming()`: the films booked for today or later, soonest first. */
export const AmcUpcoming = z.object({ films: z.array(AmcFilm) });

/** `counts({ by, from, through })`: films seen per key; from/through are the
 *  first and last showings counted, null when none were. */
export const AmcCounts = z.object({
	by: z.enum(["genre", "theatre", "month", "year"]),
	from: IsoDay.nullable(),
	through: IsoDay.nullable(),
	total: z.number().int().min(0),
	counts: z.array(z.object({ key: z.string(), films: z.number().int().min(1) })),
});

/** `film({ name })`: one film's showings, oldest first, or a miss with the
 *  names it might mean, the most recently seen first. */
export const AmcFilmLookup = z.discriminatedUnion("found", [
	z.object({
		found: z.literal(true),
		name: z.string().min(1),
		genre: z.string(),
		imdb: z.string().nullable(),
		/** The latest showing's poster, as recent's (a full https URL); absent
		 *  from a Data Worker older than it. */
		poster: z.string().nullish(),
		showings: z.array(z.object({ date: IsoDay, day: z.string().min(1), theatre: z.string().nullable() })),
	}),
	z.object({ found: z.literal(false), name: z.string().min(1), candidates: z.array(z.string()) }),
]);
