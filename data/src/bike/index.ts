// Bay Wheels (collect.ts): the account's lifetime totals once a day, through
// the Lyft app's rotating refresh token, kept in the TOKENS KV namespace.
// The snapshot is the site's bike-stats.csv (read.ts), served as text/csv.

import type { Source } from "../source";
import { collect } from "./collect";
import { deviceHeaders, tokensOf } from "./lyft";
import { snapshot } from "./read";
import { bikeMonths, bikeTotals, longestRide } from "./tools";

export const bike: Source = {
	name: "bike",
	cron: "47 13 * * *",
	async collect(env, now) {
		// Every check before the token is spent.
		if (!env.LYFT_CLIENT_BASIC) throw new Error("LYFT_CLIENT_BASIC is not set.");
		const headers = deviceHeaders(env.LYFT_DEVICE_HEADERS);
		const tokens = tokensOf(env);
		const r = await collect(env.DB, { fetch: (url, init) => fetch(url, init), tokens, basic: String(env.LYFT_CLIENT_BASIC), headers }, now);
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
