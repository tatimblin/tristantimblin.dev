// GoatCounter's daily visitors (collect.ts), every page, in D1. The site's
// file is the snapshot narrowed to its posts and demos at build time (site.ts).

import type { Source } from "../source";
import { collect } from "./collect";
import { client, DEFAULT_CODE } from "./goatcounter";
import { snapshot } from "./site";
import { pageReads, topPages, visitorTrend } from "./tools";

export const pageviews: Source = {
	name: "pageviews",
	cron: "47 13 * * *",
	async collect(env, now) {
		if (!env.GOATCOUNTER_TOKEN) throw new Error("GOATCOUNTER_TOKEN is not set.");
		const code = String(env.GOATCOUNTER_CODE ?? "").trim() || DEFAULT_CODE;
		const r = await collect(env.DB, client(code, String(env.GOATCOUNTER_TOKEN)), code, now);
		return { rows: r.rows, note: `${r.reason} ${r.since} → ${r.until}` };
	},
	snapshot: (db) => snapshot(db),
	tools: {
		top: (db, i) => topPages(db, i),
		trend: (db, i) => visitorTrend(db, i),
		page: (db, i) => pageReads(db, i),
	},
};
