// The A-List's pure rules, shared by the homepage card (src/2026/widgets/amc) and
// the data Worker (data/src/amc): the eight genre buckets and how a film's
// genre labels (IMDb's "Animation", Wikidata's "animated feature film", …)
// fall into one, a film's cache key, and its poster URL. No data imports:
// the Worker bundles this. No zod either: the homepage card bundles it too
// (the tool answers' schemas are amc.ts).

export const GENRES = ["Animation", "Action", "Comedy", "Sci-Fi", "Biopic", "Thriller", "Drama", "Other"] as const;

export type Genre = (typeof GENRES)[number];

/** Priority order: the first bucket any label matches wins. Animation first,
 *  since an animated film is also a comedy or an adventure; a biopic before
 *  the drama it always is; sci-fi before the action it usually is. Musicals
 *  and family films have no bucket of their own (too few to colour) and land
 *  in Other with everything unmatched. */
const RULES: [Exclude<Genre, "Other">, RegExp][] = [
	["Animation", /\banimat|\banime\b/i],
	["Biopic", /\bbiograph|\bbiopic/i],
	["Sci-Fi", /science[ -]fiction|\bsci-?fi\b|space (?:opera|western)|cyberpunk/i],
	["Action", /\baction\b|martial arts|superhero|war film/i],
	["Thriller", /thriller|\bhorror\b|suspense|\bcrime\b|mystery/i],
	["Comedy", /comed|\bhumou?r\b|satir|parody/i],
	["Drama", /\bdrama\b|western/i],
];

export function genreBucket(labels: readonly string[]): Genre {
	for (const [genre, re] of RULES) if (labels.some((l) => re.test(l))) return genre;
	return "Other";
}

/** A bucket name read back from the cache, tolerating a hand edit's case;
 *  anything unknown (an old "Musical") is Other. */
export function asGenre(value: unknown): Genre {
	const s = String(value ?? "").toLowerCase();
	return GENRES.find((g) => g.toLowerCase() === s) ?? "Other";
}

/** The cache key for a film: its name, lowercased, accents and punctuation
 *  dropped, so "Let's Start A Cult" and "Lets Start a Cult" are one film. */
export function filmKey(name: string): string {
	return name
		.normalize("NFKD")
		.replace(/[̀-ͯ]/g, "")
		.toLowerCase()
		.replace(/['’]/g, "")
		.replace(/&/g, " and ")
		.replace(/[^a-z0-9]+/g, " ")
		.trim()
		.replace(/ /g, "-");
}

/** A title as asked for, or as AMC lists it, keyed for a lookup: filmKey,
 *  then a leading "The" and a trailing year ("Dune (2021)") dropped, so "the
 *  batman" finds "The Batman" and "Wicked 2024" finds "Wicked". Empty when
 *  it has no letter or digit. */
export function titleKey(name: string): string {
	const k = filmKey(name);
	const bare = k.replace(/^the-(?=.)/, "").replace(/(?<=.)-(?:19|20)\d\d$/, "");
	return bare || k;
}

/** How a lookup's key (titleKey) matches a film's name: "exact", "part" (its
 *  whole words, in a row: "dune" in "Dune: Part Two", never "her" in "The
 *  Boy and the Heron"), or null. */
export function titleMatch(want: string, name: string): "exact" | "part" | null {
	const key = titleKey(name);
	if (!want) return null;
	if (key === want) return "exact";
	return `-${filmKey(name)}-`.includes(`-${want}-`) ? "part" : null;
}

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
