// Volo (collect.ts): every season and game the account has played, through
// the player dashboard's rotating refresh token, kept in the TOKENS KV
// namespace. The snapshot is the site's volo.json (read.ts).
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

export const volo: Source = {
	name: "volo",
	// Wednesdays and Thursdays: games are Tuesday nights, and two runs a week spend the rotating token twice, not seven times.
	runs: [{ at: "05:40", days: [3, 4] }],
	async collect(env, now) {
		const tokens = tokensOf(env, "Volo");
		const r = await collect(env.DB, { fetch: (url, init) => fetch(url, init), tokens }, now);
		return { rows: r.seasons + r.games, note: `${r.seasons} seasons, ${r.games} games, ${r.results} with a result${r.rotated ? "" : ", token not rotated"}` };
	},
	snapshot,
	tools: {
		seasons: (db, i) => voloSeasons(db, { sport: i.sport }),
		recent: (db, i, ctx) => voloRecent(db, { limit: i.limit, sport: i.sport }, ctx),
		next: (db, i, ctx) => voloNext(db, { sport: i.sport }, ctx),
	},
};
