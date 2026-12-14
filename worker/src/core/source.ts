// Where capabilities get their data. A capability names the sources it reads
// (its `sources`) and its `run` asks for one with `ctx.load(source)`; each
// surface supplies the loader, so a new capability adds a source without
// touching the handler, the page or this file.
//
// Two kinds:
// - A DATASET is a file in the site's src/data, named by its file name
//   (`bike-stats.csv`). The site publishes it at /chat-data/<name>
//   (src/pages/chat-data/[name].csv.ts) on every build, the nightly's included.
//   The Worker reads it from there (src/load.ts), cached for `ttlSeconds`,
//   and falls back to the copy bundled into it (src/snapshots.ts) when the
//   site doesn't answer or the file doesn't parse. The page's in-browser
//   fallback reads its own bundled copy (src/chat/local.ts).
//   A dataset the Data Worker builds (its `data`: bike-stats.csv is the
//   "bike" snapshot of bike_daily) is read from the Data Worker first, over
//   the DATA binding's fetch, so it's as fresh as D1; the site's copy and
//   the bundled one are fallbacks when it can't be reached.
// - A LIVE source is read on demand (the Spotify feed); a surface may read
//   it its own way (the page uses EventSource).
// - An RPC source is one tool of the Data Worker (data/, `tristantimblin-data`),
//   called over the /ask Worker's DATA service binding as
//   `call(source, tool, input)`. Its input varies by call, so `load` takes
//   it as a second argument; its output is checked by `parse` (the Data
//   Worker is another deploy: a changed shape fails here, not in a card).
//   Only the Worker has the binding: the page's fallback and a loader
//   without `rpc` throw, so the capability answers "I can't reach that".

import { z } from "zod";

interface SourceBase {
	/** Unique across the registry. A dataset's is its file in src/data. */
	name: string;
	/** How long a loaded value may be reused. */
	ttlSeconds: number;
}

export interface Dataset<T> extends SourceBase {
	kind: "dataset";
	/** The Data Worker snapshot this file is (GET /v1/snapshot/<data>), read
	 *  from it first in the Worker. */
	data?: string;
	/** The file's text into data. Throws when it's malformed, so a loader
	 *  can fall back to another copy (and a build fails, not a visitor). */
	parse(text: string): T;
}

/** What a live source may use to read: the surface's fetch and its vars. */
export interface LiveIO {
	fetch: typeof fetch;
	env: Record<string, string | undefined>;
}

export interface Live<T> extends SourceBase {
	kind: "live";
	read(io: LiveIO): Promise<T>;
}

/** The Data Worker's RPC surface (data/src/index.ts `Data.call`). */
export interface DataService {
	call(source: string, tool: string, input?: Record<string, unknown>): Promise<unknown>;
	/** The Data Worker's read-only fetch (snapshots); the binding has it, a stand-in may not. */
	fetch?(url: string): Promise<Response>;
}

/** An input to an RPC tool: JSON, as the Data Worker reads it. */
export type RpcInput = Record<string, string | number | boolean>;

export interface Rpc<T> extends SourceBase {
	kind: "rpc";
	/** The Data Worker's source and tool: "hevy", "weeks". */
	source: string;
	tool: string;
	/** The tool's answer into data; throws when it doesn't fit. */
	parse(raw: unknown): T;
}

export type Source<T> = Dataset<T> | Live<T> | Rpc<T>;

/** Loads a source's current value, or throws when it can't. `input` is for
 *  an RPC source (the tool's input); the other kinds ignore it. */
export type Load = <T>(source: Source<T>, input?: RpcInput) => Promise<T>;

export const defineDataset = <T>(d: Omit<Dataset<T>, "kind">): Dataset<T> => ({ kind: "dataset", ...d });
export const defineLive = <T>(l: Omit<Live<T>, "kind">): Live<T> => ({ kind: "live", ...l });
/** A Data Worker tool as a source, named "data:<source>.<tool>". */
export const defineRpc = <T>(r: Omit<Rpc<T>, "kind" | "name">): Rpc<T> => ({ kind: "rpc", name: `data:${r.source}.${r.tool}`, ...r });

/** A day as the Data Worker writes it ("2026-12-09"), for the sources'
 *  answer schemas (sources/<source>.ts). */
export const IsoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
/** Data Worker answers are reused for five minutes: the jobs behind them
 *  run hourly (music) or daily (hevy, github). */
export const RPC_TTL = 300;

/** The key a loaded value is kept under: the source's name, and an RPC
 *  call's input in a stable order. */
export const loadKey = (s: { name: string; kind: string }, input?: RpcInput) =>
	s.kind === "rpc" && input && Object.keys(input).length
		? `${s.name}?${Object.keys(input)
				.sort()
				.map((k) => `${k}=${String(input[k])}`)
				.join("&")}`
		: s.name;

/** The content type a dataset is published with, from its extension. */
export function contentType(name: string): string {
	if (name.endsWith(".csv")) return "text/csv; charset=utf-8";
	if (name.endsWith(".json")) return "application/json; charset=utf-8";
	return "text/plain; charset=utf-8";
}

/** A loader over datasets' text in hand (bundled copies, test fixtures).
 *  Live sources go to `live` (by name) when it has one, else their own
 *  `read` with `io`. RPC sources go to `rpc` (a stand-in Data Worker), and
 *  throw without one, as the page's fallback does. */
export function memoryLoader(
	text: (name: string) => string | Promise<string>,
	opts: { live?: Record<string, () => Promise<unknown>>; io?: LiveIO; rpc?: DataService } = {},
): Load {
	return (async <T>(s: Source<T>, input?: RpcInput): Promise<T> => {
		if (s.kind === "dataset") return s.parse(await text(s.name));
		if (s.kind === "rpc") {
			if (!opts.rpc) throw new Error(`no Data Worker for ${s.name}`);
			return s.parse(await opts.rpc.call(s.source, s.tool, input ?? {}));
		}
		const own = opts.live?.[s.name];
		if (own) return (await own()) as T;
		return s.read(opts.io ?? { fetch: globalThis.fetch, env: {} });
	}) as Load;
}
