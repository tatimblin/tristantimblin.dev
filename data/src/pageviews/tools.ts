// The pageviews tools: narrow, capped reads of GoatCounter's daily visitors,
// for the chat and the MCP server. Only posts and demos, at the granularity
// the site already publishes (pageviews.json carries per-page days).

import type { DB } from "../db";
import { BadInput } from "../source";
import { addDays } from "./goatcounter";

const WINDOWS = { "7d": 7, "30d": 30, "90d": 90, "365d": 365, all: 0 } as const;
type Window = keyof typeof WINDOWS;

const KINDS = { all: ["/txt/*", "/demo/*"], txt: ["/txt/*"], demo: ["/demo/*"] } as const;

const whole = (n: unknown, max: number, dflt: number, name: string) => {
	const v = n === undefined || n === "" ? dflt : Number(n);
	if (!Number.isInteger(v) || v < 1) throw new BadInput(`${name} must be a positive whole number`);
	return Math.min(v, max);
};

async function updated(db: DB) {
	const r = await db.prepare("SELECT value FROM pageviews_state WHERE key = 'updated'").first<{ value: string }>();
	return r?.value ?? null;
}

/** The first day of a window ending `until`, or "" for all time. */
const from = (until: string, w: Window) => (WINDOWS[w] ? addDays(until, -(WINDOWS[w] - 1)) : "");

/** The most-read posts and demos over a window: visitors summed by day. */
export async function topPages(db: DB, input: { window?: unknown; kind?: unknown; limit?: unknown }) {
	const window = (input.window ?? "30d") as Window;
	if (!Object.hasOwn(WINDOWS, window)) throw new BadInput('window is "7d", "30d", "90d", "365d" or "all"');
	const kind = (input.kind ?? "all") as keyof typeof KINDS;
	if (!Object.hasOwn(KINDS, kind)) throw new BadInput('kind is "txt" (posts), "demo" or "all"');
	const limit = whole(input.limit, 10, 5, "limit");
	const until = await updated(db);
	if (!until) return { window, kind, through: null, pages: [] };
	const globs = KINDS[kind];
	const { results } = await db
		.prepare(
			`SELECT path, SUM(visitors) AS reads FROM pageviews_paths
			 WHERE date >= ?1 AND date <= ?2 AND (path GLOB ?3 OR path GLOB ?4)
			 GROUP BY path ORDER BY reads DESC, path LIMIT ?5`,
		)
		.bind(from(until, window), until, globs[0], globs.at(-1), limit)
		.all<{ path: string; reads: number }>();
	return { window, kind, through: until, pages: results };
}

/** Site-wide visitors per day, or per week, over the last N days. */
export async function visitorTrend(db: DB, input: { days?: unknown; by?: unknown }) {
	const days = whole(input.days, 365, 30, "days");
	const by = input.by ?? (days > 90 ? "week" : "day");
	if (by !== "day" && by !== "week") throw new BadInput('by is "day" or "week"');
	const until = await updated(db);
	if (!until) return { days, by, through: null, total: 0, series: [] };
	const { results } = await db
		.prepare("SELECT date, visitors FROM pageviews_days WHERE date >= ?1 AND date <= ?2 ORDER BY date")
		.bind(addDays(until, -(days - 1)), until)
		.all<{ date: string; visitors: number }>();
	const total = results.reduce((s, r) => s + r.visitors, 0);
	if (by === "day") return { days, by, through: until, total, series: results };
	// Weeks counted back from the last day, each labelled by its first.
	const weeks = new Map<string, number>();
	for (const r of results) {
		const back = Math.floor((Date.parse(until) - Date.parse(r.date)) / (7 * 86400_000));
		const start = addDays(until, -(back * 7 + 6));
		weeks.set(start, (weeks.get(start) ?? 0) + r.visitors);
	}
	return { days, by, through: until, total, series: [...weeks].map(([week, visitors]) => ({ week, visitors })) };
}

/** One post or demo: all-time and last-30-days reads, first day read, by month. */
export async function pageReads(db: DB, input: { path?: unknown }) {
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
			.bind(path, until ? from(until, "30d") : "9999")
			.first<{ n: number }>();
		const { results } = await db
			.prepare("SELECT substr(date, 1, 7) AS month, SUM(visitors) AS reads FROM pageviews_paths WHERE path = ?1 GROUP BY month ORDER BY month")
			.bind(path)
			.all<{ month: string; reads: number }>();
		return { path, found: true as const, through: until, reads: all.reads, recent: recent?.n ?? 0, firstRead: all.first, lastRead: all.last, byMonth: results };
	}
	return { path: candidates[0], found: false as const, through: until };
}
