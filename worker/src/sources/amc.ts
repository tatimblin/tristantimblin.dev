// The Data Worker's amc tools as RPC sources (core/source.ts), with a zod
// schema for what each answers (@whois/domain/amc, which the Data Worker's
// contract test holds its answers to): the Data Worker is its own deploy, so its
// shapes are checked at the edge, and a field it drops fails the call (the
// capability says it can't reach it) rather than a card.
//
// The A-List films (data/src/amc/tools.ts): `recent` the films seen, newest
// first, and `upcoming` the bookings dated today or later, soonest first.
// `film` one film's showings by title, for "have you seen X?". The movies
// capability makes them cards (capabilities/movies.ts filmCard).

import { AmcFilmLookup, AmcRecent, AmcUpcoming } from "@whois/domain/amc";
import { defineRpc, RPC_TTL } from "../core/source";

/** amc `recent({ limit, from, to })`: the films seen, newest first, and how
 *  many in all, over the days asked or the whole log. */
export const amcRecent = defineRpc({ source: "amc", tool: "recent", ttlSeconds: RPC_TTL, parse: (raw) => AmcRecent.parse(raw) });

/** amc `upcoming()`: the bookings dated today or later, soonest first. */
export const amcUpcoming = defineRpc({ source: "amc", tool: "upcoming", ttlSeconds: RPC_TTL, parse: (raw) => AmcUpcoming.parse(raw) });

/** amc `film({ name })`: one film's showings by title (case, punctuation, a
 *  leading The and a year aside), or a miss with the films it might mean,
 *  most recently seen first. Seen only, never a booking ahead. */
export const amcFilm = defineRpc({ source: "amc", tool: "film", ttlSeconds: RPC_TTL, parse: (raw) => AmcFilmLookup.parse(raw) });
