// Poster URLs, shared by the AMC card (./amc.ts) and the data Worker's AMC
// tools (data/src/amc/tools.ts), so both show the same poster for a film.
// No data imports: the Worker bundles this.

/** TMDB's image CDN; a poster is `<base><size><path>`. Hotlinked, as TMDB
 *  asks: nothing is downloaded or committed. */
export const TMDB_IMAGES = "https://image.tmdb.org/t/p/";
/** TMDB's poster widths are w92, w154, w185, w342, w500, w780. The poster's
 *  CSS width (--amc-pw, measured across 320–2560px viewports) is 51px on
 *  desktop and peaks at 98px around an 880px window; on a phone it is
 *  25–35px. w185 covers 2× DPR up to 92px (every desktop, phone and
 *  portrait tablet; 3× on a phone) at a third to a half the bytes of w342
 *  (17–19 KB against 38–67 KB, sampled), which
 *  matters when the prefetch warms every poster on a slow connection. Only
 *  a 2× screen in an 840–900px window upscales it, by at most 5%. */
export const TMDB_SIZE = "w185";

/** The poster on TMDB's CDN for a cached path, or null for none (or one that
 *  isn't a bare path). */
export function tmdbPosterUrl(path: string | null | undefined, size = TMDB_SIZE): string | null {
	return path && /^\/[\w.-]+$/.test(path) ? `${TMDB_IMAGES}${size}${path}` : null;
}

/** The poster's CSS width tops out near 120px (a quarter of the largest
 *  cell), so 240 covers it at 2× DPR. */
export const POSTER_WIDTH = 240;

const CLOUDINARY = "https://amc-theatres-res.cloudinary.com/";

/**
 * AMC's poster through its own Cloudinary, cropped to exactly 2:3 at `width`:
 * `<host>/image/upload/c_fill,ar_2:3,w_<width>/<the rest>`. AMC's URLs are
 * either bare (`<host>/v123/amc-cdn/…`) or already `image/upload/…` with or
 * without a transform; any other host is returned as it is.
 */
export function posterUrl(url: string | null | undefined, width = POSTER_WIDTH): string | null {
	if (!url) return null;
	if (!url.startsWith(CLOUDINARY)) return url;
	let rest = url.slice(CLOUDINARY.length).replace(/^image\/upload\//, "");
	// Drop a transform already there: the segment before the version.
	const segs = rest.split("/");
	if (segs.length > 1 && /(^|,)[a-z]{1,3}_/.test(segs[0]) && !/^v\d+$/.test(segs[0])) rest = segs.slice(1).join("/");
	return `${CLOUDINARY}image/upload/c_fill,ar_2:3,w_${width}/${rest}`;
}

/** A film's poster as the card picks it: a poster set by hand on the cache
 *  entry, then TMDB's, then AMC's from the ticket. */
export function filmPoster(meta: { poster?: string | null; tmdb_poster?: string | null }, ticketPoster?: string | null): string | null {
	return (meta.poster ? posterUrl(meta.poster) : tmdbPosterUrl(meta.tmdb_poster)) ?? posterUrl(ticketPoster);
}
