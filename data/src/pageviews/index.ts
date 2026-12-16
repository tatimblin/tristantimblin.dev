// GoatCounter's daily visitors (api.ts, collect.ts), every page, in D1. The
// snapshot is read.ts; the site's file is it narrowed to the posts and demos
// by the nightly pull (@whois/domain/pageviews forSite). The tools are tools.ts.

import { requireSecret, type Source } from "../source";
import { collect } from "./collect";
import { client, DEFAULT_CODE } from "./api";
import { snapshot } from "./read";
import { pageviewsPage, pageviewsTop, pageviewsTrend } from "./tools";

export const pageviews: Source = {
	name: "pageviews",
	runs: [{ at: "05:30" }],
	async collect(env, now) {
		const token = requireSecret(env, "GOATCOUNTER_TOKEN");
		const code = String(env.GOATCOUNTER_CODE ?? "").trim() || DEFAULT_CODE;
		const r = await collect(env.DB, client(code, token), code, now);
		return { rows: r.rows, note: `${r.reason} ${r.since} → ${r.until}` };
	},
	snapshot: (db) => snapshot(db),
	tools: {
		top: (db, i) => pageviewsTop(db, { window: i.window, kind: i.kind, limit: i.limit }),
		trend: (db, i) => pageviewsTrend(db, { days: i.days, by: i.by }),
		page: (db, i) => pageviewsPage(db, { path: i.path }),
	},
};
