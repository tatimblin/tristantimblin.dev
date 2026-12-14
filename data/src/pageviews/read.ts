// The snapshot, GET /v1/snapshot/pageviews: every page, unfiltered. The
// Worker has no checkout, so it can't know which pages are posts; the pull
// narrows it to src/data/pageviews.json with forSite (@whois/domain/pageviews).

import type { DB } from "../db";
import { byKey, type Day, type PathDay, type Snapshot } from "@whois/domain/pageviews";

export async function snapshot(db: DB): Promise<Snapshot> {
	const state = await db.prepare("SELECT key, value FROM pageviews_state").all<{ key: string; value: string }>();
	const v = Object.fromEntries(state.results.map((r) => [r.key, r.value]));
	const days = (await db.prepare("SELECT date, visitors FROM pageviews_days ORDER BY date").all<Day>()).results;
	const first = days.findIndex((d) => d.visitors > 0);
	const pathDays = (await db.prepare("SELECT date, path, visitors FROM pageviews_paths ORDER BY date, path").all<PathDay>()).results;
	return {
		updated: v.updated ?? null,
		source: "goatcounter",
		code: v.code ?? null,
		metric: "visitors",
		// Zero days before counting began are dropped; ones inside it stay.
		days: first === -1 ? [] : days.slice(first),
		pathDays: pathDays.sort(byKey),
	};
}
