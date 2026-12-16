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
//   ┆ 214th play · first heard Mar 2021       ┆
//   ╰┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄╯

import * as z from "zod/mini";
import { cleanLine } from "../sanitize";
import { defineCard } from "./define";
import { HttpsUrl, IsoDate, WidgetName } from "./schema";
import { isHttpsUrl } from "../url";

const Ms = z.number().check(z.int(), z.nonnegative());
const Whole = z.number().check(z.int(), z.positive());

/** The track's plays all time (this one counted), the day he first heard
 *  it, and its artist's rank by plays in `year`. `since` is the day the
 *  history starts, when it starts this year: the figures count from it
 *  (and a first-heard day isn't one). */
export const TrackHistory = z.object({
	plays: Whole,
	firstHeard: z.optional(IsoDate),
	artistRank: z.optional(Whole),
	year: z.optional(z.number().check(z.int(), z.minimum(2000), z.maximum(2100))),
	since: z.optional(IsoDate),
});
export type TrackHistory = z.infer<typeof TrackHistory>;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** 1 → "1st", 42 → "42nd", 113 → "113th". */
export function ordinal(n: number): string {
	const teen = n % 100 >= 11 && n % 100 <= 13;
	const suffix = teen ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th");
	return `${n}${suffix}`;
}

/** "Mar 2021"; with the day, "Dec 12, 2026". */
const monthYear = (d: string) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
const dayMonthYear = (d: string) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}, ${d.slice(0, 4)}`;

/** "214th play · first heard Mar 2021 · #1 artist in 2026"; while the
 *  history starts this year, "2nd play · #3 artist · since Dec 12, 2026". */
export function historyLine(h: TrackHistory): string {
	return [
		`${ordinal(h.plays)} play`,
		...(h.firstHeard && !h.since ? [`first heard ${monthYear(h.firstHeard)}`] : []),
		...(h.artistRank ? [`#${h.artistRank} artist${h.year && !h.since ? ` in ${h.year}` : ""}`] : []),
		...(h.since ? [`since ${dayMonthYear(h.since)}`] : []),
	].join(" · ");
}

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
	/** His history with it, when the scrobbler answered in time: drawn as
	 *  one caption line. Optional and added later: z.object strips keys it
	 *  doesn't know, so a tab from before it reads the card without it. */
	history: z.optional(TrackHistory),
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
		return `${d.title}: ${d.track}${caption ? ` (${caption})` : ""}${d.history ? `. ${historyLine(d.history)}` : ""}`;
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

/** A reading of the spotify-stream-player stream, as its package's `parse`
 *  gives it (NowPlaying in @tristimb/spotify-stream-player/stream). */
export interface StreamState {
	track: string;
	artists: string;
	album: string;
	url: string;
	cover?: string;
	covers?: unknown;
	playing: boolean;
	/** Milliseconds in, and the track's length (0 when unknown). */
	progress: number;
	duration: number;
	/** Unix ms: when `progress` was measured. */
	at: number;
}

/** A stream reading as the card's data, its names cleaned (they come from
 *  Spotify: one line, no escapes or bidi tricks); null with no track. The
 *  Worker's now_playing tool and the page's live card both read it this way. */
export function trackFromStream(s: StreamState): TrackData | null {
	const line = (v: string) => cleanLine(v, { collapse: true });
	const name = line(s.track);
	if (!name) return null;
	const artists = line(s.artists);
	const album = line(s.album);
	const art = albumArt(s.cover, s.covers);
	const d = TrackData.safeParse({
		name: "spotify",
		title: s.playing ? "spotify · now playing" : "spotify · last played",
		track: name,
		...(artists ? { artists } : {}),
		...(album ? { album } : {}),
		...(isHttpsUrl(s.url) ? { href: s.url } : {}),
		...(art ? { art } : {}),
		playing: s.playing,
		// Where it is, only with a length to measure it by.
		...(s.duration ? { progressMs: Math.round(Math.min(s.progress, s.duration)), durationMs: Math.round(s.duration), at: Math.round(s.at) } : {}),
	});
	return d.success ? d.data : null;
}
