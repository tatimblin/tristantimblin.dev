// GoatCounter's API, ported from tools/pageviews (fetch.mjs + lib.mjs), whose
// comments explain each rule. Ported rather than imported: lib.mjs pulls in
// tools/lib/ledger.mjs, which reads files with node:fs.
//
//   GET /api/v0/stats/total?start=&end=   → { stats: [{ day, daily }] }
//   GET /api/v0/stats/hits?start=&end=&limit=100[&exclude_paths=1,2]
//                                         → { more, hits: [{ path_id, path, event, stats: [{ day, daily }] }] }
// `daily` is visitors that day. Auth is a Bearer key with read-stats.

import { normalisePath } from "../../../src/lib/analytics/path";

/** One request every 300 ms stays under the 4-a-second limit. */
export const SPACING_MS = 300;
/** A pager that never stops saying `more` is an error. */
export const MAX_PAGES = 50;
const CHUNK_DAYS = 30;
const HITS_LIMIT = 100;

export const DEFAULT_CODE = "tristantimblin";

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** `day` (YYYY-MM-DD) shifted by `n` days. */
export const addDays = (day: string, n: number) => isoDay(Date.parse(`${day}T00:00:00Z`) + n * 86400_000);

/** The UTC date `n` days before `now` (seconds). */
export const daysAgo = (n: number, now: number) => addDays(isoDay(now * 1000), -n);

export function dateRange(from: string, to: string) {
	const out: string[] = [];
	for (let day = from; day <= to; day = addDays(day, 1)) out.push(day);
	return out;
}

export interface Chunk {
	start: string;
	end: string;
}

/** Contiguous UTC ranges a UTC day past each end of [since, until], never
 *  past today (GoatCounter buckets days in the site's time zone). */
export function requestChunks(since: string, until: string, today: string, size = CHUNK_DAYS): Chunk[] {
	const first = addDays(since, -1);
	const lastWanted = addDays(until, 1);
	const last = lastWanted > today ? today : lastWanted;
	const chunks: Chunk[] = [];
	for (let from = first; from <= last; from = addDays(from, size)) {
		const to = addDays(from, size - 1) < last ? addDays(from, size - 1) : last;
		chunks.push({ start: `${from}T00:00:00Z`, end: `${to}T23:59:59Z` });
	}
	return chunks;
}

export interface Stat {
	day?: string;
	daily?: unknown;
}

export interface Hit {
	path_id: number;
	path: string;
	event?: boolean;
	stats: Stat[];
}

const count = (n: unknown) => (Number.isFinite(Number(n)) && Number(n) > 0 ? Number(n) : 0);

export function totalStats(body: unknown): Stat[] {
	const stats = (body as { stats?: unknown } | null)?.stats;
	if (!Array.isArray(stats)) throw new Error("/stats/total: no `stats` array in the response — has the API changed?");
	return stats;
}

export function hitsPage(body: unknown): { hits: Hit[]; more: boolean } {
	const b = body as { hits?: unknown; more?: unknown } | null;
	if (!b || !Array.isArray(b.hits)) throw new Error("/stats/hits: no `hits` array in the response — has the API changed?");
	for (const hit of b.hits) {
		if (typeof hit?.path_id !== "number" || !Array.isArray(hit.stats)) throw new Error("/stats/hits: a hit without `path_id` or `stats` — has the API changed?");
	}
	return { hits: b.hits, more: b.more === true };
}

/** date → visitors, summed so chunks add up. */
export function addTotals(acc: Map<string, number>, stats: Stat[]) {
	for (const s of stats) if (s?.day) acc.set(s.day, (acc.get(s.day) ?? 0) + count(s.daily));
	return acc;
}

/** "date\tpath" → visitors, for every page (no events), paths normalised.
 *  Unlike lib.mjs's addHits there's no known-page filter: that's site.ts. */
export function addHits(acc: Map<string, number>, hits: Hit[]) {
	for (const hit of hits) {
		if (hit.event) continue;
		const path = normalisePath(hit.path);
		if (!path) continue;
		for (const s of hit.stats) {
			const visitors = count(s?.daily);
			if (!s?.day || !visitors) continue;
			const key = `${s.day}\t${path}`;
			acc.set(key, (acc.get(key) ?? 0) + visitors);
		}
	}
	return acc;
}

export type Get = (path: string, query: string) => Promise<unknown>;

/** Hosted GoatCounter now and then answers a valid, authorised request with
 *  its HTML "Not found" page, so a 404 is retried like a 5xx or a dropped
 *  connection (tools/pageviews/lib.mjs retryDelay, #134). 401/403 and other
 *  4xx are real and fail at once. */
const RETRY_DELAYS_MS = [2_000, 5_000, 15_000];

/** How long to wait before a retry, or null to give up. `status` is 0 for a
 *  network error; `attempt` counts retries already made. */
export function retryDelay(status: number, attempt: number, resetSeconds: string | null = null): number | null {
	if (attempt >= RETRY_DELAYS_MS.length) return null;
	if (status === 429) return (Number(resetSeconds) || 1) * 1000 + 100;
	if (status === 0 || status === 404 || status >= 500) return RETRY_DELAYS_MS[attempt]!;
	return null;
}

/** A GET client for one site: spaced requests, retries, loud errors. */
export function client(
	code: string,
	token: string,
	f: typeof fetch = fetch,
	sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
): Get {
	const base = `https://${code}.goatcounter.com/api/v0`;
	let last = 0;
	return async (path, query) => {
		const where = `GoatCounter ${path}?${query}`;
		for (let attempt = 0; ; attempt++) {
			const wait = last + SPACING_MS - Date.now();
			if (wait > 0) await sleep(wait);
			last = Date.now();
			let res: Response;
			try {
				res = await f(`${base}${path}?${query}`, { headers: { authorization: `Bearer ${token}`, accept: "application/json" } });
			} catch (err) {
				const delay = retryDelay(0, attempt);
				if (delay === null) throw new Error(`${where}: ${(err as Error)?.message ?? err}`);
				await sleep(delay);
				continue;
			}
			if (res.ok) return res.json();
			const body = await res.text();
			const delay = retryDelay(res.status, attempt, res.headers.get("x-rate-limit-reset"));
			if (delay !== null) {
				await sleep(delay);
				continue;
			}
			const hint = res.status === 401 ? " (bad API key)" : res.status === 403 ? " (the key lacks a permission: it needs read-stats)" : "";
			// GoatCounter's error pages are whole HTML documents: keep the log readable.
			const detail = body.match(/<h1>([^<]*)<\/h1>\s*<p>([^<]*)<\/p>/);
			throw new Error(`${where} ${res.status}${hint}: ${detail ? `${detail[1]}: ${detail[2]}` : body.slice(0, 200)}`);
		}
	};
}

/** Every page of /stats/total and /stats/hits for [since, until]. */
export async function read(get: Get, since: string, until: string, today: string) {
	const totals = new Map<string, number>();
	const perPath = new Map<string, number>();
	for (const { start, end } of requestChunks(since, until, today)) {
		addTotals(totals, totalStats(await get("/stats/total", new URLSearchParams({ start, end }).toString())));
		const seen: number[] = [];
		for (let page = 0; ; page++) {
			if (page >= MAX_PAGES) throw new Error(`/stats/hits still says "more" after ${MAX_PAGES} pages.`);
			const q = new URLSearchParams({ start, end, limit: String(HITS_LIMIT) });
			if (seen.length) q.set("exclude_paths", seen.join(","));
			const { hits, more } = hitsPage(await get("/stats/hits", q.toString()));
			addHits(perPath, hits);
			seen.push(...hits.map((h) => h.path_id));
			if (!more || !hits.length) break;
		}
	}
	const days = dateRange(since, until).map((date) => ({ date, visitors: totals.get(date) ?? 0 }));
	const paths = [...perPath]
		.map(([key, visitors]) => {
			const [date, path] = key.split("\t") as [string, string];
			return { date, path, visitors };
		})
		.filter((r) => r.date >= since && r.date <= until);
	return { days, paths };
}
