// The AMC A-List history (collect.ts): every visit Cinemoo has, through its
// MCP server and a rotating OAuth refresh token kept in the TOKENS KV
// namespace, then each film's IMDb id, genre (Wikidata) and poster (TMDB,
// secret TMDB_TOKEN; else Cinemoo's). The snapshot is { amc, films }: the
// site's amc.json and amc-films.json (read.ts), which the nightly pulls apart
// (tools/data/pull.ts).

import type { Source } from "../source";
import { tokensOf } from "../tokens";
import { collect } from "./collect";
import { snapshot } from "./read";
import { amcCounts, amcFilm, amcRecent, amcUpcoming } from "./tools";

/** A tool's clock: now, read once per call. */
const ctx = () => ({ now: Math.floor(Date.now() / 1000) });

export const amc: Source = {
	name: "amc",
	cron: "47 13 * * *",
	async collect(env, now) {
		const tokens = tokensOf(env, "Cinemoo");
		const tmdbToken = typeof env.TMDB_TOKEN === "string" ? env.TMDB_TOKEN : null;
		const r = await collect(env.DB, { fetch: (url, init) => fetch(url, init), tokens, tmdbToken }, now);
		return {
			rows: r.movies,
			note:
				`${r.movies - r.upcoming} seen, ${r.upcoming} booked, from ${r.visits} visits; ${r.films} films written (${r.added} new, ${r.posters} posters)` +
				`${r.tmdb ? "" : ", TMDB_TOKEN not set"}${r.failed ? `, ${r.failed} lookups failed (retried tomorrow)` : ""}${r.rotated ? "" : ", token not rotated"}`,
		};
	},
	snapshot: (db) => snapshot(db),
	tools: {
		recent: (db, i) => amcRecent(db, i, ctx()),
		counts: (db, i) => amcCounts(db, i, ctx()),
		film: (db, i) => amcFilm(db, i, ctx()),
		upcoming: (db, i) => amcUpcoming(db, i, ctx()),
	},
};
