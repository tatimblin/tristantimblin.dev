// The Data Worker's volo tools as RPC sources (core/source.ts), with a zod
// schema for what each answers (@whois/domain/volo, which the Data Worker's
// contract test holds its answers to). /chat asks for softball only
// (`sport: "softball"`), as the homepage's tile shows it: the softball
// capability passes it on every load.
//
// `seasons` every season newest first, its record, where it finished after
// the playoffs, its runs and its games; `recent` the games played, newest
// first; `next` the next fixture. Never a place.

import { VoloNext, VoloRecent, VoloSeasons } from "@whois/domain/volo";
import { defineRpc, RPC_TTL } from "../core/source";

/** volo `seasons({ sport })`. */
export const voloSeasons = defineRpc({ source: "volo", tool: "seasons", ttlSeconds: RPC_TTL, parse: (raw) => VoloSeasons.parse(raw) });

/** volo `recent({ limit, sport })`. */
export const voloRecent = defineRpc({ source: "volo", tool: "recent", ttlSeconds: RPC_TTL, parse: (raw) => VoloRecent.parse(raw) });

/** volo `next({ sport })`. */
export const voloNext = defineRpc({ source: "volo", tool: "next", ttlSeconds: RPC_TTL, parse: (raw) => VoloNext.parse(raw) });
