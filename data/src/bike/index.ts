// Bay Wheels (collect.ts): the account's lifetime totals once a day, through
// the Lyft app's rotating refresh token, kept in the TOKENS KV namespace.
// The snapshot is the site's bike-stats.csv (read.ts), served as text/csv.

import { requireSecret, type Source } from "../source";
import { tokensOf } from "../tokens";
import { collect } from "./collect";
import { deviceHeaders } from "./lyft";
import { snapshot } from "./read";
import { bikeMonths, bikeTotals, longestRide } from "./tools";

export const bike: Source = {
	name: "bike",
	cron: "47 13 * * *",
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
		longest_ride: (db) => longestRide(db),
	},
};
