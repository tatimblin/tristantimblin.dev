// The Worker's loader (core/source.ts's `Load`).
//
// A dataset comes from the site: <SITE_URL>/chat-data/<name>, which every
// site build publishes (the nightly's included), so the Worker is as fresh as
// the site without being redeployed. The order:
//   1. this isolate's memory, while the value is younger than its TTL;
//   2. the Workers Cache API, under the published URL, for the TTL (a no-op
//      on *.workers.dev, where step 1 carries it);
//   3. the site itself, then stored in both;
//   4. the copy bundled into the Worker at its deploy (src/snapshots.ts),
//      when the site doesn't answer, answers with an error, or sends a file
//      that doesn't parse. It's kept for a minute before the site is tried
//      again. The Worker never goes dark for want of the site.
// Every load from 2 to 4 logs one JSON line saying which copy was used:
//   {"event":"chat_data","name":"bike-stats.csv","from":"site"}
//
// A dataset the Data Worker builds (its `data`) is read from the DATA
// binding's fetch first, before step 2: `"from":"data"`. Failing that, the
// steps above, with the reason logged.
//
// A live source (Spotify) is read with the Worker's fetch, and a result that
// isn't null is reused from memory for its TTL.
//
// An RPC source is one Data Worker tool, called over the DATA service
// binding, its answer reused from memory for its TTL (per input). No
// binding, or a call that fails, throws: the capability says it can't
// reach it. Each call logs `{"event":"chat_data","name":"data:hevy.weeks","from":"rpc"}`
// (the source and tool only, never the input).

import { loadKey, type Dataset, type DataService, type Live, type Load, type Rpc, type RpcInput, type Source } from "./core/source";

/** How long a site that failed is left alone, in seconds. */
export const SNAPSHOT_RETRY = 60;
/** How long the site gets to send a dataset. */
export const SITE_TIMEOUT_MS = 3000;

export type From = "data" | "cache" | "site" | "snapshot" | "rpc";

export interface WorkerLoaderOptions {
	/** The site's origin, "https://tristantimblin.dev". Empty: snapshots only. */
	siteUrl?: string;
	/** Each dataset's bundled text, by name. */
	snapshots: Record<string, string>;
	/** The Worker's vars, for live sources. */
	env?: Record<string, string | undefined>;
	/** The Data Worker (the DATA service binding), for RPC sources. */
	data?: DataService;
	fetch?: typeof fetch;
	/** The Cache API's cache (caches.default); none in tests or outside Workers. */
	cache?: Cache | null;
	/** Values already loaded in this isolate: share one across requests. */
	memo?: Map<string, { until: number; value: unknown }>;
	/** Keeps the worker alive for a cache write after the answer. */
	waitUntil?: (p: Promise<unknown>) => void;
	now?: () => number;
	log?: (line: string) => void;
}

/** The published URL of a dataset. */
export const datasetUrl = (siteUrl: string, name: string) => new URL(`/chat-data/${encodeURIComponent(name)}`, siteUrl).toString();

export function workerLoader(o: WorkerLoaderOptions): Load {
	const fetchImpl = o.fetch ?? fetch;
	const memo = o.memo ?? new Map();
	const now = o.now ?? Date.now;
	const log = o.log ?? ((line: string) => console.log(line));
	const waitUntil = o.waitUntil ?? ((p: Promise<unknown>) => void p.catch(() => {}));

	const remember = (name: string, value: unknown, seconds: number) => {
		if (Number.isFinite(seconds) && seconds > 0) memo.set(name, { until: now() + seconds * 1000, value });
	};
	const said = (name: string, from: From, reason?: string) =>
		log(JSON.stringify({ event: "chat_data", name, from, ...(reason ? { reason } : {}) }));

	/** The Data Worker's snapshot of a dataset, or why not. */
	async function fromData<T>(d: Dataset<T>): Promise<{ value: T } | { reason: string }> {
		if (!o.data?.fetch) return { reason: "no DATA binding" };
		try {
			const res = await o.data.fetch(`https://data/v1/snapshot/${d.data}`);
			if (!res.ok) throw new Error(`data HTTP ${res.status}`);
			return { value: d.parse(await res.text()) };
		} catch (e) {
			return { reason: e instanceof Error ? e.message : String(e) };
		}
	}

	async function dataset<T>(d: Dataset<T>): Promise<T> {
		let reason = "no SITE_URL";
		if (d.data) {
			const r = await fromData(d);
			if ("value" in r) {
				remember(d.name, r.value, d.ttlSeconds);
				said(d.name, "data");
				return r.value;
			}
			reason = o.siteUrl ? r.reason : `${r.reason}; no SITE_URL`;
		}
		if (o.siteUrl) {
			const url = datasetUrl(o.siteUrl, d.name);
			try {
				const hit = await o.cache?.match(url);
				if (hit) {
					const value = d.parse(await hit.text());
					remember(d.name, value, d.ttlSeconds);
					said(d.name, "cache", d.data ? reason : undefined);
					return value;
				}
			} catch {
				// a cache that fails or holds a bad copy: ask the site
			}
			const ctrl = new AbortController();
			const timer = setTimeout(() => ctrl.abort(), SITE_TIMEOUT_MS);
			try {
				const res = await fetchImpl(url, { signal: ctrl.signal });
				if (!res.ok) throw new Error(`HTTP ${res.status}`);
				const text = await res.text();
				const value = d.parse(text);
				remember(d.name, value, d.ttlSeconds);
				if (o.cache) {
					const copy = new Response(text, { headers: { "content-type": res.headers.get("content-type") ?? "text/plain", "cache-control": `max-age=${d.ttlSeconds}` } });
					waitUntil(o.cache.put(url, copy).catch(() => {}));
				}
				said(d.name, "site", d.data ? reason : undefined);
				return value;
			} catch (e) {
				reason = e instanceof Error ? e.message : String(e);
			} finally {
				clearTimeout(timer);
			}
		}
		const text = o.snapshots[d.name];
		if (text === undefined) throw new Error(`no snapshot of ${d.name}`);
		const value = d.parse(text);
		remember(d.name, value, Math.min(d.ttlSeconds, SNAPSHOT_RETRY));
		said(d.name, "snapshot", reason);
		return value;
	}

	async function live<T>(l: Live<T>): Promise<T> {
		const value = await l.read({ fetch: fetchImpl, env: o.env ?? {} });
		if (value !== null && value !== undefined) remember(l.name, value, l.ttlSeconds);
		return value;
	}

	async function rpc<T>(r: Rpc<T>, input: RpcInput): Promise<T> {
		if (!o.data) throw new Error(`no DATA binding for ${r.name}`);
		const value = r.parse(await o.data.call(r.source, r.tool, input));
		remember(loadKey(r, input), value, r.ttlSeconds);
		said(r.name, "rpc");
		return value;
	}

	return (async <T>(s: Source<T>, input?: RpcInput): Promise<T> => {
		const m = memo.get(loadKey(s, input));
		if (m && m.until > now()) return m.value as T;
		return s.kind === "dataset" ? dataset(s) : s.kind === "rpc" ? rpc(s, input ?? {}) : live(s);
	}) as Load;
}
