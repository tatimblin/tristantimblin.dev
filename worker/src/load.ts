// The Worker's loader (core/source.ts's `Load`).
//
// Each dataset has one source. One the Data Worker builds (its `data`: the
// ride log) is read from the DATA binding's fetch, its snapshot of the data:
// `"from":"data"`. Any other (the posts index) comes from the site:
// <SITE_URL>/chat-data/<name>, which every site build publishes, so the
// Worker is as fresh as the site without being redeployed: `"from":"site"`.
// A value is kept in this isolate's memory for its TTL. A source that fails,
// answers with an error or sends a file that doesn't parse throws, and the
// capability says it can't reach it. Each load logs one JSON line:
//   {"event":"chat_data","name":"posts.json","from":"site"}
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

/** How long the site gets to send a dataset. */
export const SITE_TIMEOUT_MS = 3000;

export type From = "data" | "site" | "rpc";

export interface WorkerLoaderOptions {
	/** The site's origin, "https://tristantimblin.dev", for the datasets it publishes. */
	siteUrl?: string;
	/** The Worker's vars, for live sources. */
	env?: Record<string, string | undefined>;
	/** The Data Worker (the DATA service binding), for its datasets and RPC sources. */
	data?: DataService;
	fetch?: typeof fetch;
	/** Values already loaded in this isolate: share one across requests. */
	memo?: Map<string, { until: number; value: unknown }>;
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

	const remember = (name: string, value: unknown, seconds: number) => {
		if (Number.isFinite(seconds) && seconds > 0) memo.set(name, { until: now() + seconds * 1000, value });
	};
	const said = (name: string, from: From) => log(JSON.stringify({ event: "chat_data", name, from }));

	/** The Data Worker's snapshot of a dataset. */
	async function fromData(snapshot: string): Promise<string> {
		if (!o.data?.fetch) throw new Error(`no DATA binding for ${snapshot}`);
		const res = await o.data.fetch(`https://data/v1/snapshot/${snapshot}`);
		if (!res.ok) throw new Error(`data HTTP ${res.status}`);
		return res.text();
	}

	/** The site's published copy of a dataset. */
	async function fromSite(d: Dataset<unknown>): Promise<string> {
		if (!o.siteUrl) throw new Error(`no SITE_URL for ${d.name}`);
		const res = await fetchImpl(datasetUrl(o.siteUrl, d.name), { signal: AbortSignal.timeout(SITE_TIMEOUT_MS) });
		if (!res.ok) throw new Error(`HTTP ${res.status}`);
		return res.text();
	}

	async function dataset<T>(d: Dataset<T>): Promise<T> {
		const value = d.parse(d.data ? await fromData(d.data) : await fromSite(d));
		remember(d.name, value, d.ttlSeconds);
		said(d.name, d.data ? "data" : "site");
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
		const key = loadKey(s, input);
		const m = memo.get(key);
		if (m && m.until > now()) return m.value as T;
		// The memo is isolate-wide and keyed by model-chosen inputs: an expired
		// entry goes, so it holds only what's live.
		if (m) memo.delete(key);
		return s.kind === "dataset" ? dataset(s) : s.kind === "rpc" ? rpc(s, input ?? {}) : live(s);
	}) as Load;
}
