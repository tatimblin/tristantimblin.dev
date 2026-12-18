// The pageviews tools: narrow, capped reads of GoatCounter's daily visitors,
// for the chat and the MCP server. Only posts and demos, at the granularity
// the site already publishes (pageviews.json carries per-page days). No
// clock: every window ends on the last day collected (`through`).

import type { DB } from "../db";
import { BadInput, enumOf, wholeNumber } from "../source";
import { addDays } from "@whois/domain/time";

const WINDOWS = { "7d": 7, "30d": 30, "90d": 90, "365d": 365, all: 0 } as const;
type Window = keyof typeof WINDOWS;

const KINDS = { all: ["/txt/*", "/demo/*"], txt: ["/txt/*"], demo: ["/demo/*"] } as const;

async function updated(db: DB) {
	const r = await db.prepare("SELECT value FROM pageviews_state WHERE key = 'updated'").first<{ value: string }>();
	return r?.value ?? null;
}

/** The first day of a window ending `until`, or "" for all time. */
const start = (until: string, w: Window) => (WINDOWS[w] ? addDays(until, -(WINDOWS[w] - 1)) : "");

/** The most-read posts and demos over a window (`from`/`through`, inclusive;
 *  all time starts on the first page row): visitors summed by day. */
export async function pageviewsTop(db: DB, input: { window?: unknown; kind?: unknown; limit?: unknown }) {
	const window = enumOf(input.window, "window", Object.keys(WINDOWS) as Window[], "30d");
	const kind = enumOf(input.kind, "kind", Object.keys(KINDS) as (keyof typeof KINDS)[], "all");
	const limit = wholeNumber(input.limit, "limit", { max: 10, dflt: 5 });
	const until = await updated(db);
	if (!until) return { window, kind, from: null, through: null, pages: [] };
	const globs = KINDS[kind];
	const from = start(until, window) || ((await db.prepare("SELECT min(date) AS d FROM pageviews_paths").first<{ d: string | null }>())?.d ?? until);
	const { results } = await db
		.prepare(
			`SELECT path, SUM(visitors) AS reads FROM pageviews_paths
			 WHERE date >= ?1 AND date <= ?2 AND (path GLOB ?3 OR path GLOB ?4)
			 GROUP BY path ORDER BY reads DESC, path LIMIT ?5`,
		)
		.bind(from, until, globs[0], globs.at(-1), limit)
		.all<{ path: string; reads: number }>();
	return { window, kind, from, through: until, pages: results };
}

/** Site-wide visitors per day, week or month, over the last N days collected
 *  (a year at most, leap day included), or every day since counting began
 *  (`days: "all"`, from the first day with a visitor). Weeks count back from
 *  the last day, each labelled by its first; months are calendar months. */
export async function pageviewsTrend(db: DB, input: { days?: unknown; by?: unknown }) {
	const all = input.days === "all";
	const asked = all ? 0 : wholeNumber(input.days, "days", { max: 366, dflt: 30 });
	const until = await updated(db);
	const first = all && until ? ((await db.prepare("SELECT min(date) AS d FROM pageviews_days WHERE visitors > 0").first<{ d: string | null }>())?.d ?? until) : null;
	const days = first && until ? Math.round((Date.parse(until) - Date.parse(first)) / 86400_000) + 1 : asked;
	const by = enumOf(input.by, "by", ["day", "week", "month"], days > 90 ? "week" : "day");
	if (!until) return { days, by, from: null, through: null, total: 0, series: [] };
	const from = first ?? addDays(until, -(days - 1));
	const { results } = await db
		.prepare("SELECT date, visitors FROM pageviews_days WHERE date >= ?1 AND date <= ?2 ORDER BY date")
		.bind(from, until)
		.all<{ date: string; visitors: number }>();
	const total = results.reduce((s, r) => s + r.visitors, 0);
	if (by === "day") return { days, by, from, through: until, total, series: results };
	const buckets = new Map<string, number>();
	for (const r of results) {
		const back = Math.floor((Date.parse(until) - Date.parse(r.date)) / (7 * 86400_000));
		const key = by === "month" ? r.date.slice(0, 7) : addDays(until, -(back * 7 + 6));
		buckets.set(key, (buckets.get(key) ?? 0) + r.visitors);
	}
	const series = [...buckets].map(([k, visitors]) => (by === "month" ? { month: k, visitors } : { week: k, visitors }));
	return { days, by, from, through: until, total, series };
}

/** One post or demo: all-time and last-30-days reads, first and last day
 *  read, reads by month. A miss is found: false with the counted posts and
 *  demos whose path holds the slug. */
export async function pageviewsPage(db: DB, input: { path?: unknown }) {
	const raw = typeof input.path === "string" ? input.path.trim().toLowerCase() : "";
	if (!raw || raw.length > 200) throw new BadInput('path is a post or demo, like "/txt/mega-desk/" or "mega-desk"');
	// A bare slug is tried as a post, then as a demo.
	const candidates = raw.startsWith("/") ? [raw.replace(/\/?$/, "/")] : [`/txt/${raw}/`, `/demo/${raw}/`];
	if (!candidates.every((p) => /^\/(txt|demo)\/[a-z0-9_.~-]+\/$/.test(p))) throw new BadInput("path is a post (/txt/<slug>/) or a demo (/demo/<slug>/)");
	const until = await updated(db);
	for (const path of candidates) {
		const all = await db
			.prepare("SELECT SUM(visitors) AS reads, min(date) AS first, max(date) AS last FROM pageviews_paths WHERE path = ?1")
			.bind(path)
			.first<{ reads: number | null; first: string | null; last: string | null }>();
		if (!all?.reads) continue;
		const recent = await db
			.prepare("SELECT COALESCE(SUM(visitors), 0) AS n FROM pageviews_paths WHERE path = ?1 AND date >= ?2")
			.bind(path, until ? start(until, "30d") : "9999")
			.first<{ n: number }>();
		const { results } = await db
			.prepare("SELECT substr(date, 1, 7) AS month, SUM(visitors) AS reads FROM pageviews_paths WHERE path = ?1 GROUP BY month ORDER BY month")
			.bind(path)
			.all<{ month: string; reads: number }>();
		return { path, found: true as const, through: until, reads: all.reads, recent: recent?.n ?? 0, first: all.first, last: all.last, months: results };
	}
	const slug = candidates[0]!.split("/")[2]!;
	const near = await db
		.prepare(
			`SELECT DISTINCT path FROM pageviews_paths
			 WHERE (path GLOB '/txt/*' OR path GLOB '/demo/*') AND instr(path, ?1) > 0 ORDER BY path LIMIT 10`,
		)
		.bind(slug)
		.all<{ path: string }>();
	return { path: candidates[0], found: false as const, through: until, candidates: near.results.map((r) => r.path) };
}
