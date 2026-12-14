// Volo (collect.ts): every season and game the account has played, through
// the player dashboard's rotating refresh token, kept in the TOKENS KV
// namespace. The snapshot is the site's volo.json (read.ts), byte for byte.
//
// Wednesdays and Thursdays only, as the nightly ran it: every game so far is
// on a Tuesday evening Pacific, so Wednesday has the night's scores and
// Thursday is the backstop (late scores, a failed Wednesday, a Wednesday
// league). Every run spends and rotates the token, so two a week, not seven.

import type { Source } from "../source";
import { tokensOf } from "../tokens";
import { collect } from "./collect";
import { snapshot } from "./read";
import { voloNext, voloRecent, voloSeasons } from "./tools";

/** The tools' clock: now, read once per call. */
const clock = () => ({ now: Math.floor(Date.now() / 1000) });

export const volo: Source = {
	name: "volo",
	cron: "47 13 * * 3,4",
	async collect(env, now) {
		const tokens = tokensOf(env, "Volo");
		const r = await collect(env.DB, { fetch: (url, init) => fetch(url, init), tokens }, now);
		return { rows: r.seasons + r.games, note: `${r.seasons} seasons, ${r.games} games, ${r.results} with a result${r.rotated ? "" : ", token not rotated"}` };
	},
	snapshot,
	// The file itself, tab-indented as it's committed: JSON all the same.
	snapshotType: "application/json; charset=utf-8",
	tools: {
		seasons: (db) => voloSeasons(db),
		recent: (db, i) => voloRecent(db, { limit: i.limit }, clock()),
		next: (db) => voloNext(db, clock()),
	},
};
