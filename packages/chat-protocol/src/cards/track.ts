// kind "track" v1: what Tristan is playing, with where it is in the track.
// A snapshot when it's made (progressMs as of `at`); the page moves the bar
// on from there and, on the newest card, keeps it live from the same feed
// the home page's player opens. Everything else (SSH, a model, a client
// without the kind) reads the text.
//
//   ╭┄ spotify · now playing ┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄╮
//   ┆ ▓▓▓  New Slang                         ┆
//   ┆ ▓▓▓  The Shins · Oh, Inverted World    ┆
//   ┆ [■■■■■■■■··················] 1:12 / 3:51┆
//   ╰┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄╯

import * as z from "zod/mini";
import { defineCard } from "./define";
import { HttpsUrl, WidgetName } from "./schema";

const Ms = z.number().check(z.int(), z.nonnegative());

export const TrackData = z.object({
	name: z.optional(WidgetName),
	/** "spotify · now playing", or "spotify · last played". */
	title: z.string().check(z.minLength(1)),
	track: z.string().check(z.minLength(1)),
	/** The credited artists, as said: "Big Thief, Adrianne Lenker". */
	artists: z.optional(z.string().check(z.minLength(1))),
	album: z.optional(z.string().check(z.minLength(1))),
	/** The track on Spotify. */
	href: z.optional(HttpsUrl),
	/** The album's cover, square, on Spotify's image CDN (albumArt). */
	art: z.optional(HttpsUrl),
	/** Playing when the card was made; a paused or last-played track is false. */
	playing: z.boolean(),
	/** How far in, as of `at`, and the track's length. */
	progressMs: z.optional(Ms),
	durationMs: z.optional(z.number().check(z.int(), z.positive())),
	/** Unix milliseconds: when progressMs was true. */
	at: z.optional(z.number().check(z.int(), z.positive())),
});
export type TrackData = z.infer<typeof TrackData>;

export const track = defineCard({
	kind: "track",
	v: 1,
	schema: TrackData,
	media: { field: "art", ratio: 1, alt: "album" },
	// "spotify · now playing: New Slang (The Shins · Oh, Inverted World)", as stat@1 said it.
	text: (d) => {
		const caption = [d.artists, d.album].filter(Boolean).join(" · ");
		return `${d.title}: ${d.track}${caption ? ` (${caption})` : ""}`;
	},
});

/** Spotify's image hosts: i.scdn.co, and *.scdn.co / *.spotifycdn.com. */
const ART_HOST = /^(?:[a-z0-9-]+\.)*(?:scdn\.co|spotifycdn\.com)$/;

/** An album cover fit to draw: https, on Spotify's image CDN, nothing odd in it. */
export function isAlbumArt(u: unknown): u is string {
	if (typeof u !== "string" || u.length > 300) return false;
	try {
		const url = new URL(u);
		return url.protocol === "https:" && !url.username && !url.password && !url.port && ART_HOST.test(url.hostname);
	} catch {
		return false;
	}
}

/** The cover to draw from what Spotify (or the feed) gives: the smallest of
 *  `covers` at least `min` wide (a 64px tile on a 2x screen wants 128), else
 *  the largest of them, else `cover`. Undefined when none is fit to draw. */
export function albumArt(cover: unknown, covers?: unknown, min = 128): string | undefined {
	const list = Array.isArray(covers)
		? covers
				.map((c) => (c && typeof c === "object" ? (c as { url?: unknown; width?: unknown }) : {}))
				.filter((c): c is { url: string; width: number } => isAlbumArt(c.url) && typeof c.width === "number" && c.width > 0)
				.sort((a, b) => a.width - b.width)
		: [];
	const pick = list.find((c) => c.width >= min) ?? list.at(-1);
	if (pick) return pick.url;
	return isAlbumArt(cover) ? cover : undefined;
}
