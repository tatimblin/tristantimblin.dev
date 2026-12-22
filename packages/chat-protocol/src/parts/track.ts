// The track part, a special: track@1's now playing, its live bar and its
// history line.

import * as z from "zod/mini";
import type { Widget } from "../cards/define";
import { PartMeta } from "../cards/schema";
import { historyLine, TrackData } from "../cards/track";

export const TrackPart = z.extend(z.omit(TrackData, { name: true, title: true }), { type: z.literal("track"), ...PartMeta });
export type TrackPart = z.infer<typeof TrackPart>;

/** The part's words: "New Slang (The Shins · Oh, Inverted World). 2nd play". */
export function trackWords(p: Omit<TrackPart, "type">): string {
	const by = [p.artists, p.album].filter(Boolean).join(" · ");
	return `${p.track}${by ? ` (${by})` : ""}${p.history ? `. ${historyLine(p.history)}` : ""}`;
}

/** A reading (the feed's, as `trackFromStream` makes it) as the card the
 *  now_playing tool draws: its title over its track part, its text the
 *  frame's (../parts/text.ts). The page draws one from the stream with
 *  this too, without the frame's text for every part. */
export function trackCard({ name, title, ...d }: TrackData): Widget {
	return { kind: "card", v: 1, data: { ...(name ? { name } : {}), title, parts: [{ type: "track", source: "music", ...d }] }, text: `${title}: ${trackWords(d)}` };
}
