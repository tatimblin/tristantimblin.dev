#!/usr/bin/env bun
/**
 * AMC A-List film metadata — each film's IMDb id and genre bucket, cached in
 * src/data/amc-films.json (committed), keyed by filmKey(name).
 *
 * Runs in the data Worker after each collect (or by hand). For every film in
 * src/data/amc.json that the cache doesn't know yet, it asks Wikidata (keyless
 * SPARQL: a title search, narrowed to films with an IMDb id released within a
 * year either side of the screening) for the IMDb id and genre labels, and
 * buckets them with genreBucket (src/widgets/amc/genres.ts). A SEEN film
 * Wikidata can't place is cached as Other with no IMDb id, and the widget
 * links it to an IMDb search; a BOOKED film it can't place, or a request that
 * FAILS, caches nothing, so tomorrow's run tries again.
 *
 * The cache is never rewritten, only added to: an existing entry keeps every
 * field as it is (fix a genre or an id by hand and it stays fixed), and only
 * gains the AMC movie id when it has none. `poster` on an entry overrides
 * AMC's poster URL.
 *
 * Reads and writes D1 (amc_orders, amc_films; store.mjs), or with --json the
 * two files, or with --json --d1 both. Only the films that changed are
 * written to D1, so a hand edit made there meanwhile isn't overwritten.
 *
 * Exits 0 even when Wikidata is down: the widget renders uncached films as
 * Other, and the next run fills them in.
 *
 * The data Worker runs enrich() and lookup() after each collect
 * (data/src/amc/collect.ts); store.mjs (node:fs) loads in main() only, so
 * the Worker can bundle this file.
 */
import { filmKey, genreBucket } from "../../src/widgets/amc/genres.ts";
import { D1Error } from "../data/d1.mjs";
import { changedFilms } from "./rows.mjs";

const SPARQL = "https://query.wikidata.org/sparql";
const UA = "tristantimblin.dev-amc-enrich/1.0 (https://tristantimblin.dev; nightly widget data)";

/** The film's title as Wikidata would have it: AMC's event and format
 *  suffixes and a disambiguating "(2024)" dropped. Exported for the tests. */
export function searchTitle(name) {
	return name
		.replace(/\s*\((?:19|20)\d{2}\)\s*$/, "")
		.replace(/\s*[:\-–]\s*(?:the\s+)?(?:imax|dolby|3d|prime|early access|fan event|opening night|unlimited screening|re-?release|\d+(?:st|nd|rd|th) anniversary)\b.*$/i, "")
		.trim();
}

/** The year a showing's date string falls in ("2024-01-10" or "January 10,
 *  2024"). */
export function screeningYear(movie) {
	const m = String(movie.iso ?? movie.date ?? "").match(/\b((?:19|20)\d{2})\b/);
	return m ? Number(m[1]) : null;
}

const query = (title) => `
SELECT ?item ?ordinal ?imdb ?date ?genre ?type WHERE {
  SERVICE wikibase:mwapi {
    bd:serviceParam wikibase:endpoint "www.wikidata.org";
                    wikibase:api "EntitySearch";
                    mwapi:search ${JSON.stringify(title)};
                    mwapi:language "en";
                    mwapi:limit "50".
    ?item wikibase:apiOutputItem mwapi:item.
    ?ordinal wikibase:apiOrdinal true.
  }
  # Instances of the film classes, not P279*: the search's other hits (a car
  # maker for "Ferrari") would make a subclass walk time out.
  VALUES ?class { wd:Q11424 wd:Q24869 wd:Q29168811 wd:Q202866 wd:Q93204 wd:Q506240 }
  ?item wdt:P31 ?class;
        wdt:P345 ?imdb.
  OPTIONAL { ?item wdt:P577 ?date. }
  OPTIONAL { ?item wdt:P136/rdfs:label ?genre. FILTER(LANG(?genre) = "en") }
  OPTIONAL { ?item wdt:P31/rdfs:label ?type. FILTER(LANG(?type) = "en") }
}`;

/**
 * The best candidate from the SPARQL rows: films whose earliest release is
 * within a year either side of the screening (a January showing of a
 * December release; an early showing of next January's), nearest year first, then Wikidata's search rank. Its genre labels include
 * its instance-of labels ("animated feature film" lives there, not in genre).
 * Null when nothing fits. Exported for the tests.
 */
export function pickCandidate(bindings, year) {
	const items = new Map();
	for (const b of bindings) {
		const v = (k) => b[k]?.value;
		const id = v("item");
		if (!id || !/^tt\d+$/.test(v("imdb") ?? "")) continue;
		const it = items.get(id) ?? { ordinal: Number(v("ordinal") ?? 99), imdb: v("imdb"), year: Infinity, labels: new Set() };
		const y = Number(String(v("date") ?? "").slice(0, 4));
		if (y > 0) it.year = Math.min(it.year, y);
		for (const k of ["genre", "type"]) if (v(k)) it.labels.add(v(k));
		items.set(id, it);
	}
	const fits = [...items.values()]
		.filter((it) => year == null || (Number.isFinite(it.year) && it.year >= year - 1 && it.year <= year + 1))
		.sort((a, b) => (year == null ? 0 : Math.abs(year - a.year) - Math.abs(year - b.year)) || a.ordinal - b.ordinal);
	const best = fits[0];
	return best ? { imdb_id: best.imdb, labels: [...best.labels].sort() } : null;
}

/** Wikidata's best candidate for one showing, or null. Throws when the
 *  request fails. Exported for the data Worker. */
export async function lookup(movie, fetchFn = fetch) {
	const res = await fetchFn(`${SPARQL}?${new URLSearchParams({ query: query(searchTitle(movie.name)), format: "json" })}`, {
		headers: { "user-agent": UA, accept: "application/sparql-results+json" },
		signal: AbortSignal.timeout(60_000),
	});
	if (!res.ok) throw new Error(`${res.status} ${res.statusText} from Wikidata`);
	const body = await res.json();
	return pickCandidate(body?.results?.bindings ?? [], screeningYear(movie));
}

/**
 * The cache with every film in `movies` accounted for: existing entries
 * untouched but for a missing amc_id, new ones from `lookup` (which throws to
 * mean "try again tomorrow"). Returns the cache and what changed.
 * Exported for the tests.
 */
export async function enrich(movies, cache, lookupFn) {
	const out = { ...cache };
	const byAmcId = new Map(Object.entries(out).filter(([, e]) => e?.amc_id).map(([k, e]) => [String(e.amc_id), k]));
	const added = [];
	const failed = [];
	const pending = [];
	let changed = false;
	for (const movie of movies) {
		if (!movie?.name) continue;
		const key = (movie.id != null && byAmcId.get(String(movie.id))) || filmKey(movie.name);
		if (out[key]) {
			if (movie.id != null && out[key].amc_id == null) {
				out[key] = { ...out[key], amc_id: String(movie.id) };
				byAmcId.set(String(movie.id), key);
				changed = true;
			}
			continue;
		}
		try {
			const hit = await lookupFn(movie);
			// A booked film may not be on Wikidata yet (or not with its IMDb id
			// and release date): a miss is retried every night until the
			// showing is seen, and only then cached as Other.
			if (!hit && movie.upcoming) {
				pending.push(movie.name);
				continue;
			}
			out[key] = {
				title: movie.name,
				imdb_id: hit?.imdb_id ?? null,
				primary_genre: hit ? genreBucket(hit.labels) : "Other",
				...(movie.id != null ? { amc_id: String(movie.id) } : {}),
			};
			if (movie.id != null) byAmcId.set(String(movie.id), key);
			added.push(`${movie.name} → ${out[key].primary_genre}${hit ? ` (${hit.imdb_id})` : " (no match)"}`);
			changed = true;
		} catch (err) {
			failed.push(`${movie.name}: ${err?.message ?? err}`);
		}
	}
	const sorted = Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
	return { cache: sorted, changed, added, failed, pending };
}

/** enrich() from the read store, its changes written to every store.
 *  Exported for the tests. */
export async function enrichStores(stores, lookupFn) {
	const { movies } = await stores.read.readAmc();
	const cache = await stores.read.readFilms();
	const result = await enrich(movies, cache, lookupFn);
	if (result.changed) {
		const changed = changedFilms(cache, result.cache);
		for (const store of stores.write) {
			await store.writeFilms(result.cache, changed);
			console.log(`Wrote ${Object.keys(changed).length} of ${Object.keys(result.cache).length} films to ${store.name}`);
		}
	}
	return result;
}

async function main() {
	const { openStores } = await import("./store.mjs");
	const pause = () => new Promise((r) => setTimeout(r, 500));
	const result = await enrichStores(openStores(), async (m) => {
		await pause(); // gentle on the public endpoint
		return lookup(m);
	});

	for (const a of result.added) console.log(`Added ${a}`);
	for (const f of result.failed) console.log(`::warning::AMC enrich: ${f} — will retry next run.`);
	for (const p of result.pending) console.log(`AMC enrich: ${p} is booked and not on Wikidata yet — will retry next run.`);
	if (!result.changed) console.log("Every film is cached — nothing to do.");
}

if (import.meta.main) {
	main().catch((err) => {
		console.log(`::warning::AMC enrich failed: ${err?.stack ?? err}`);
		// Wikidata being down is a warning; D1 refusing the write is a failure.
		if (err instanceof D1Error) process.exitCode = 1;
	});
}
