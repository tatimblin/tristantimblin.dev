// The site's file from the snapshot (read.ts). The Worker has no checkout, so
// it can't know which pages are posts: its snapshot carries every page, and
// the nightly pull narrows it to src/data/pageviews.json's shape with the
// slugs in src/content:
//
//   import { forSite } from "../../data/src/pageviews/site.ts";
//   const json = forSite(await (await fetch(".../v1/snapshot/pageviews")).json(), { posts, demos });
//
// Pure, with no Worker imports, so the build can import it as is.

import { addDays } from "@whois/domain/time";
import { normalisePath } from "../../../src/lib/analytics/path";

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

/** src/data/pageviews.json, the committed ledger. */
export interface Ledger extends Snapshot {
	paths: Record<string, { reads: number; recent: number }>;
}

/** "reads" in a page's `recent` figure. */
const RECENT_DAYS = 30;

// The committed ledger's orders (pathDays by date then path, `paths` by
// path), so the file diffs cleanly against the committed one.
export const byKey = (a: PathDay, b: PathDay) => `${a.date}\t${a.path}`.localeCompare(`${b.date}\t${b.path}`);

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
	const from = until && addDays(until, -(RECENT_DAYS - 1));
	for (const r of [...pathDays].sort((a, b) => a.path.localeCompare(b.path))) {
		const p = (paths[r.path] ??= { reads: 0, recent: 0 });
		p.reads += r.visitors;
		if (r.date >= from && r.date <= until) p.recent += r.visitors;
	}
	return { updated: snap.updated, source: snap.source, code: snap.code, metric: snap.metric, days: snap.days, pathDays, paths };
}
