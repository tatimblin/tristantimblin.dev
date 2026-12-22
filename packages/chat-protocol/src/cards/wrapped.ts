// kind "wrapped" v1: a year of listening, the way Spotify Wrapped puts it:
// the minutes as the headline, a few totals, the top five artists and the
// top five songs (ranked, most played first), the top album and the share
// of it after midnight. The caption says what the figures cover when it
// isn't the whole year (the history's start).
//
//   ╭┄ spotify · 2026 wrapped ┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄╮
//   ┆ 1,312 min                                ┆
//   ┆ plays 412 · artists 96                   ┆
//   ┆ top artists   01 Mitski         40       ┆
//   ┆ top songs     01 Nobody         9 Mitski ┆
//   ┆ late nights: 18% after midnight          ┆
//   ╰┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄╯

import * as z from "zod/mini";
import { defineCard } from "./define";
import { StatFigure, WidgetName } from "./schema";

const Line = z.string().check(z.minLength(1));

/** An artist, a song or an album, with its plays. A song's or album's
 *  artist is the first credited. */
export const Ranked = z.object({
	name: Line,
	artist: z.optional(Line),
	plays: z.number().check(z.int(), z.nonnegative()),
});
export type Ranked = z.infer<typeof Ranked>;

export const WrappedData = z.object({
	name: z.optional(WidgetName),
	/** "spotify · 2026 wrapped". */
	title: Line,
	/** The minutes as said: "1,312"; `value` the number. */
	display: Line,
	value: z.optional(z.number()),
	/** "min". */
	unit: z.optional(Line),
	/** A few totals: plays, artists, new artists. */
	items: z.optional(z.array(StatFigure).check(z.maxLength(4))),
	/** The top five artists and songs, most played first. */
	artists: z.array(Ranked).check(z.maxLength(5)),
	tracks: z.array(Ranked).check(z.maxLength(5)),
	album: z.optional(Ranked),
	/** The share of the minutes from midnight to 5am, 0 to 1. */
	lateNight: z.optional(z.number().check(z.minimum(0), z.maximum(1))),
	/** What the figures cover, when not the whole year. */
	caption: z.optional(Line),
});
export type WrappedData = z.infer<typeof WrappedData>;

/** "Nobody by Mitski". */
export const rankedName = (r: Ranked) => (r.artist ? `${r.name} by ${r.artist}` : r.name);
/** "1. Mitski (40 plays)". */
const ranked = (r: Ranked, i: number) => `${i + 1}. ${rankedName(r)} (${r.plays} play${r.plays === 1 ? "" : "s"})`;
/** "late nights: 18% after midnight". */
export const lateNightLine = (share: number) => `late nights: ${Math.round(share * 100)}% after midnight`;

export const wrapped = defineCard({
	kind: "wrapped",
	v: 1,
	schema: WrappedData,
	// "spotify · 2026 wrapped: 1,312 min. plays: 412. top artists: 1. Mitski (40 plays). top songs: 1. Nobody by Mitski (9 plays). top album: …"
	text: (d) =>
		[
			`${d.title}: ${d.unit ? `${d.display} ${d.unit}` : d.display}`,
			...(d.items?.length ? [d.items.map((i) => `${i.label}: ${i.value}`).join(", ")] : []),
			`top artists: ${d.artists.map(ranked).join(", ") || "none"}`,
			`top songs: ${d.tracks.map(ranked).join(", ") || "none"}`,
			...(d.album ? [`top album: ${rankedName(d.album)}`] : []),
			...(d.lateNight !== undefined ? [lateNightLine(d.lateNight)] : []),
			...(d.caption ? [d.caption] : []),
		].join(". "),
});

/** "01", "02": a rank as the card numbers it. */
const rank = (i: number) => String(i + 1).padStart(2, "0");

/** The two ranked lists as the card draws them (Readout rows): "01 Mitski",
 *  its plays, and a song's artist as the detail. */
export function wrappedLists(d: Pick<WrappedData, "artists" | "tracks">): { label: string; rows: { label: string; value: string; detail?: string }[] }[] {
	const plays = (n: number) => `${n} play${n === 1 ? "" : "s"}`;
	return [
		{ label: "top artists", rows: d.artists.map((r, i) => ({ label: `${rank(i)} ${r.name}`, value: plays(r.plays) })) },
		{ label: "top songs", rows: d.tracks.map((r, i) => ({ label: `${rank(i)} ${r.name}`, value: plays(r.plays), ...(r.artist ? { detail: r.artist } : {}) })) },
	];
}

/** The lines under the lists: the top album, the late-night share. */
export const wrappedLines = (d: Pick<WrappedData, "album" | "lateNight">): string[] => [
	...(d.album ? [`top album: ${rankedName(d.album)}`] : []),
	...(d.lateNight !== undefined ? [lateNightLine(d.lateNight)] : []),
];
