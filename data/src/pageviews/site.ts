// The snapshot and the site's file. The Worker has no checkout, so it can't
// know which pages are posts: its snapshot carries every page, and the build
// step that pulls it narrows it to src/data/pageviews.json's shape with the
// slugs in src/content:
//
//   import { forSite } from "../../data/src/pageviews/site.ts";
//   const json = forSite(await (await fetch(".../v1/snapshot/pageviews")).json(), { posts, demos });
//
// Pure, with no Worker imports, so the build can import it as is.

import { normalisePath } from "../../../src/lib/analytics/path";
import type { DB } from "../db";

export interface Day {
	date: string;
	visitors: number;
}

export interface PathDay {
	date: string;
	path: string;
	visitors: number;
}

/** GET /v1/snapshot/pageviews: every page, unfiltered. */
export interface Snapshot {
	updated: string | null;
	source: "goatcounter";
	code: string | null;
	metric: "visitors";
	days: Day[];
	pathDays: PathDay[];
}

/** src/data/pageviews.json, as tools/pageviews/fetch.mjs writes it. */
export interface Ledger extends Snapshot {
	paths: Record<string, { reads: number; recent: number }>;
}

/** "reads" in a page's `recent` figure. */
const RECENT_DAYS = 30;

// The orders fetch.mjs leaves things in (ledger.mjs mergeWindow, lib.mjs
// summarise), so the file diffs cleanly against the committed one.
const byKey = (a: PathDay, b: PathDay) => `${a.date}\t${a.path}`.localeCompare(`${b.date}\t${b.path}`);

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

/** The pages the site counts: every post (/txt/<slug>/) and demo (/demo/<slug>/). */
export function knownPaths({ posts = [], demos = [] }: { posts?: string[]; demos?: string[] }) {
	return new Set(
		[...posts.map((s) => `/txt/${s}/`), ...demos.map((s) => `/demo/${s}/`)].map(normalisePath).filter((p): p is string => !!p),
	);
}

/** The snapshot narrowed to the site's pages, with each page's all-time
 *  `reads` and last-30-days `recent`: src/data/pageviews.json exactly. */
export function forSite(snap: Snapshot, slugs: { posts?: string[]; demos?: string[] }): Ledger {
	const known = knownPaths(slugs);
	const pathDays = snap.pathDays.filter((r) => known.has(r.path)).sort(byKey);
	const paths: Ledger["paths"] = {};
	const until = snap.updated ?? "";
	const from = until && new Date(Date.parse(`${until}T00:00:00Z`) - (RECENT_DAYS - 1) * 86400_000).toISOString().slice(0, 10);
	for (const r of [...pathDays].sort((a, b) => a.path.localeCompare(b.path))) {
		const p = (paths[r.path] ??= { reads: 0, recent: 0 });
		p.reads += r.visitors;
		if (r.date >= from && r.date <= until) p.recent += r.visitors;
	}
	return { updated: snap.updated, source: snap.source, code: snap.code, metric: snap.metric, days: snap.days, pathDays, paths };
}
