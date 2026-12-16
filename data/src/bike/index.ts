// Bay Wheels (collect.ts, api.ts): the account's lifetime totals once a day, through
// the Lyft app's rotating refresh token, kept in the TOKENS KV namespace.
// The snapshot is the site's bike-stats.csv (read.ts), served as text/csv.

import { requireSecret, type Source } from "../source";
import { tokensOf } from "../tokens";
import { collect } from "./collect";
import { deviceHeaders } from "./api";
import { snapshot } from "./read";
import { bikeBest, bikeMonths, bikeTotals, bikeWeek } from "./tools";

export const bike: Source = {
	name: "bike",
	runs: [{ at: "05:25" }],
	async collect(env, now) {
		// Every check before the token is spent.
		const basic = requireSecret(env, "LYFT_CLIENT_BASIC");
		const headers = deviceHeaders(env.LYFT_DEVICE_HEADERS);
		const tokens = tokensOf(env, "Lyft");
		const r = await collect(env.DB, { fetch: (url, init) => fetch(url, init), tokens, basic, headers }, now);
		return {
			rows: 1,
			note: `${r.date}: ${r.rides} rides${r.rotated ? "" : ", token not rotated"}${r.degraded ? ", DEGRADED grant (check LYFT_DEVICE_HEADERS)" : ""}`,
		};
	},
	snapshot,
	snapshotType: "text/csv; charset=utf-8",
	tools: {
		totals: (db) => bikeTotals(db),
		months: (db, i) => bikeMonths(db, { months: i.months }),
		week: (db, i) => bikeWeek(db, { ago: i.ago }),
		best: (db, i) => bikeBest(db, { month: i.month }),
	},
};
