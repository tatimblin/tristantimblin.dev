// kind "track" v1: what Tristan is playing, with where it is in the track.
// A snapshot when it's made (progressMs as of `at`); the page moves the bar
// on from there and, on the newest card, keeps it live from the same feed
// the home page's player opens. Everything else (SSH, a model, a client
// without the kind) reads the text.
//
//   ╭┄ spotify · now playing ┄┄┄┄┄┄┄┄┄╮
//   ┆ New Slang                       ┆
//   ┆ The Shins · Oh, Inverted World  ┆
//   ┆ ━━━━━━━━━━──────────  1:12 3:51 ┆
//   ╰┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄╯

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
	// "spotify · now playing: New Slang (The Shins · Oh, Inverted World)", as stat@1 said it.
	text: (d) => {
		const caption = [d.artists, d.album].filter(Boolean).join(" · ");
		return `${d.title}: ${d.track}${caption ? ` (${caption})` : ""}`;
	},
});
