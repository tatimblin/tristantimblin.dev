// The Data Worker's amc tools as RPC sources (core/source.ts), with a zod
// schema for what each answers: the Data Worker is its own deploy, so its
// shapes are checked at the edge, and a field it drops fails the call (the
// capability says it can't reach it) rather than a card.
//
// The A-List films (data/src/amc/tools.ts): `recent` the films seen, newest
// first, and `upcoming` the bookings dated today or later, soonest first.
// What the Data Worker answers is read into a film card's data
// (@whois/chat-protocol/cards/film.ts) HERE and only here, so a change to its shape is a change to this
// section. Its answer is assumed to be, per film:
//   { name, date: "YYYY-MM-DD", day: "Saturday", genre: "Drama",
//     imdb: "tt…" | null, poster: "https://…" | null }
// (recent's films carry theatre too, which no card shows: it's dropped).

import { z } from "zod";
import { isHttpsUrl } from "@whois/chat-protocol/url";
import { defineRpc, IsoDay, RPC_TTL } from "../core/source";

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
	ttlSeconds: RPC_TTL,
	parse: (raw) => {
		const r = AmcRecent.parse(raw);
		return { total: r.total, films: r.films.map(filmCard) };
	},
});

/** amc `upcoming()`: the bookings dated today or later, soonest first, as cards. */
export const amcUpcoming = defineRpc({ source: "amc", tool: "upcoming", ttlSeconds: RPC_TTL, parse: (raw) => ({ films: AmcUpcoming.parse(raw).films.map(filmCard) }) });
