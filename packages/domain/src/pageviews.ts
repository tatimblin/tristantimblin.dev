// The pageview rules the site, the data Worker and the nightly share: the one
// shape a counted path takes, and the narrowing of the Worker's snapshot (every
// page) to the site's file (its posts and demos). The Worker has no checkout,
// so it can't know which pages are posts; the nightly pull (tools/data/lib.ts)
// passes the slugs in src/content. No zod: the site's client bundle imports
// normalisePath.

import { addDays } from "./time";

/**
 * The one shape a counted path takes: what the page sends to GoatCounter
 * (Layout's `<meta name="hit-path">`), what the data Worker keys its rows on
 * (data/src/pageviews), and what the pages look counts up by
 * (src/lib/pageviews.ts). One function so the three can never disagree.
 *
 *   - a leading and a trailing slash (the site serves every page as a
 *     directory, astro.config `trailingSlash: "always"`);
 *   - no query and no hash;
 *   - lowercase, with runs of slashes collapsed and `index.html` dropped;
 *   - anything else — a scheme-relative `//host`, `..`, whitespace, encoded
 *     bytes, a path longer than any real page's — is junk, and comes back null.
 */

/** Longer than any real page's path; the scanner paths are not. */
const MAX_LENGTH = 200;

/** Lowercase letters, digits and the URL-safe punctuation the slugs use. */
const SAFE = /^[a-z0-9/_.~-]*$/;

export function normalisePath(input: string | null | undefined): string | null {
	if (typeof input !== "string") return null;
	let path = input.trim();
	if (!path) return null;

	// A full URL keeps only its path.
	if (/^[a-z][a-z0-9+.-]*:/i.test(path)) {
		try {
			path = new URL(path).pathname;
		} catch {
			return null;
		}
	}
	if (!path.startsWith("/") || path.startsWith("//")) return null;

	path = path.split(/[?#]/, 1)[0].toLowerCase();
	if (!SAFE.test(path)) return null;

	const segments = path.split("/").filter(Boolean);
	if (segments.some((segment) => segment === "." || segment === "..")) return null;
	if (segments.at(-1) === "index.html") segments.pop();

	const out = segments.length ? `/${segments.join("/")}/` : "/";
	return out.length > MAX_LENGTH ? null : out;
}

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
