// AMC A-List films — read at build time from amc.json (the tickets, written by
// data/src/amc/api.ts) joined with amc-films.json (each film's IMDb id and
// genre bucket, written by data/src/amc/enrich.ts and hand-editable). Amc.astro
// hands the result to the client as JSON; ./arc.ts lays it out.
import amc from "../../data/amc.json";
import cache from "../../data/amc-films.json";
import { asGenre, filmKey, filmPoster, type Genre } from "@whois/domain/amc-rules";
import { MONTHS } from "../../lib/format";

export { POSTER_WIDTH, posterUrl, TMDB_IMAGES, TMDB_SIZE, tmdbPosterUrl } from "@whois/domain/amc-rules";

/** One film as the client sees it: short keys, since all of them ship in the
 *  page. */
export interface Film {
	/** The film's name. */
	n: string;
	/** The showing's local date, YYYY-MM-DD. */
	d: string;
	/** The genre bucket. */
	g: Genre;
	/** IMDb: the title page, or a search when the id is unknown. */
	h: string;
	/** The poster: TMDB's, else AMC's cropped to 2:3; null when neither has
	 *  one (the card shows the title on its genre's tint). */
	p: string | null;
	/** Booked, not yet seen (as of the fetch; the client re-checks the date). */
	u?: true;
}

export interface Movie {
	id?: string | null;
	name?: string | null;
	poster?: string | null;
	date?: string | null;
	iso?: string | null;
	upcoming?: boolean;
}

export interface CacheEntry {
	title?: string;
	imdb_id?: string | null;
	primary_genre?: string;
	amc_id?: string | null;
	poster?: string | null;
	/** TMDB's movie id and poster path ("/abc.jpg"), from data/src/amc/posters.ts. */
	tmdb_id?: number | null;
	tmdb_poster?: string | null;
	/** When TMDB last had no poster for it (YYYY-MM-DD). */
	tmdb_checked?: string;
}

export function imdbHref(imdbId: string | null | undefined, name: string): string {
	return imdbId && /^tt\d+$/.test(imdbId)
		? `https://www.imdb.com/title/${imdbId}/`
		: `https://www.imdb.com/find/?q=${encodeURIComponent(name)}`;
}

/** The showing's date as YYYY-MM-DD: the fetch's `iso`, or parsed from its
 *  display string ("January 10, 2024") for tickets fetched before it had one. */
export function isoDate(movie: Movie): string | null {
	if (movie.iso && /^\d{4}-\d{2}-\d{2}$/.test(movie.iso)) return movie.iso;
	const m = String(movie.date ?? "").match(/^\s*([A-Za-z]{3})[A-Za-z]*\.?\s+(\d{1,2}),?\s+(\d{4})/);
	const month = m ? MONTHS.findIndex((name) => name.toLowerCase() === m[1].toLowerCase()) : -1;
	if (!m || month < 0) return null;
	return `${m[3]}-${String(month + 1).padStart(2, "0")}-${m[2].padStart(2, "0")}`;
}

/**
 * The tickets as films, in watch order (by date; a stable sort, so two
 * showings on one day keep the fetch's order), joined with the metadata
 * cache by AMC movie id, then by name. A film the cache doesn't know yet is
 * Other with an IMDb search link. Tickets with no name or no readable date
 * are dropped.
 */
export function buildFilms(movies: Movie[], films: Record<string, CacheEntry>): Film[] {
	const byAmcId = new Map<string, CacheEntry>();
	for (const e of Object.values(films)) if (e?.amc_id) byAmcId.set(String(e.amc_id), e);

	const out: Film[] = [];
	for (const m of movies) {
		const d = isoDate(m);
		if (!m.name || !d) continue;
		const meta = (m.id != null ? byAmcId.get(String(m.id)) : undefined) ?? films[filmKey(m.name)] ?? {};
		out.push({
			n: m.name,
			d,
			g: asGenre(meta.primary_genre),
			h: imdbHref(meta.imdb_id, m.name),
			p: filmPoster(meta, m.poster),
			...(m.upcoming ? { u: true as const } : {}),
		});
	}
	return out.map((f, i) => [f, i] as const).sort(([a, i], [b, j]) => a.d.localeCompare(b.d) || i - j).map(([f]) => f);
}

export function getFilms(): Film[] {
	return buildFilms(amc.movies as Movie[], cache as Record<string, CacheEntry>);
}
