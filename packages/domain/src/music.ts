// The music source's tool answers that /ask reads, as zod schemas: the data
// Worker's contract test (data/src/music/music.test.ts) parses its answers
// with them, and /ask's Spotify source (worker/src/sources/spotify.ts)
// parses what it receives with them, so the two can't drift apart.

import { z } from "zod";

/** music `now`: what Spotify says is playing, asked live through the
 *  scrobbler (at most every 20 seconds there). When nothing plays it's the
 *  last track played, `playing` false; `track` is null when there's none at
 *  all. Names are Spotify's, not Tristan's. */
export const MusicNow = z.object({
	playing: z.boolean(),
	track: z.string().min(1).nullable(),
	/** The credited artists, joined: "Big Thief, Adrianne Lenker". */
	artists: z.string(),
	album: z.string().min(1).optional(),
	/** The track on open.spotify.com. */
	url: z.string().url().startsWith("https://").optional(),
	/** How far into the track, when Spotify said, and its length. */
	progressMs: z.number().int().min(0).optional(),
	durationMs: z.number().int().positive().optional(),
	/** Unix milliseconds: when this answer was read. `progressMs` was true
	 *  then (up to the scrobbler's 20-second reuse earlier). */
	at: z.number().int().positive(),
});
export type MusicNow = z.infer<typeof MusicNow>;
