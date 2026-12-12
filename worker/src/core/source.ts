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
//   fallback reads its own bundled copy (src/terminal/local.ts).
// - A LIVE source is read on demand (the Spotify feed); a surface may read
//   it its own way (the page uses EventSource).

interface SourceBase {
	/** Unique across the registry. A dataset's is its file in src/data. */
	name: string;
	/** How long a loaded value may be reused. */
	ttlSeconds: number;
}

export interface Dataset<T> extends SourceBase {
	kind: "dataset";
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

export type Source<T> = Dataset<T> | Live<T>;

/** Loads a source's current value, or throws when it can't. */
export type Load = <T>(source: Source<T>) => Promise<T>;

export const defineDataset = <T>(d: Omit<Dataset<T>, "kind">): Dataset<T> => ({ kind: "dataset", ...d });
export const defineLive = <T>(l: Omit<Live<T>, "kind">): Live<T> => ({ kind: "live", ...l });

/** The content type a dataset is published with, from its extension. */
export function contentType(name: string): string {
	if (name.endsWith(".csv")) return "text/csv; charset=utf-8";
	if (name.endsWith(".json")) return "application/json; charset=utf-8";
	return "text/plain; charset=utf-8";
}

/** A loader over datasets' text in hand (bundled copies, test fixtures).
 *  Live sources go to `live` (by name) when it has one, else their own
 *  `read` with `io`. */
export function memoryLoader(
	text: (name: string) => string | Promise<string>,
	opts: { live?: Record<string, () => Promise<unknown>>; io?: LiveIO } = {},
): Load {
	return (async <T>(s: Source<T>): Promise<T> => {
		if (s.kind === "dataset") return s.parse(await text(s.name));
		const own = opts.live?.[s.name];
		if (own) return (await own()) as T;
		return s.read(opts.io ?? { fetch: globalThis.fetch, env: {} });
	}) as Load;
}
