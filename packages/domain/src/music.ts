// The music history's answers, as zod schemas: what the spotify-scrobbler's
// RPC (`wrapped`, `stats`, `moments`, `history`) returns, which the data
// Worker passes through (data/src/music/history.ts) and /ask reads
// (worker/src/sources/music.ts). Both sides parse with these, so they can't
// drift apart. The shapes are the contract's
// (~/.claude/plans/music-wrapped-contract.md); change them there first.
//
// Days are local (Pacific) days, the day a play started. Minutes are whole.
// A question outside the history answers zeros and empty lists with
// `complete` false, never an error. Names are Spotify's, not Tristan's.

import { z } from "zod";
import { IsoDay } from "./schema";

const Count = z.number().int().min(0);
const Share = z.number().min(0).max(1);
const Hour = z.number().int().min(0).max(23);
const Name = z.string().min(1);

export const MUSIC_KINDS = ["artist", "track", "album"] as const;
export const STATS_METRICS = ["top", "count", "first", "last"] as const;
export const MOMENT_KINDS = ["discoveries", "streaks", "obsession", "comebacks", "late_night"] as const;
export type MomentKind = (typeof MOMENT_KINDS)[number];

/** A year the tools take: the contract's bounds. */
export const Year = z.number().int().min(2000).max(2100);
const Month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

/** Pictures on Spotify's image CDN, an album's covers or an artist's
 *  photos, in Spotify's sizes. */
const Images = z.array(z.object({ url: z.string(), width: z.number().nullable(), height: z.number().nullable() }));
/** An entry's page on Spotify. Both are left out when the scrobbler has
 *  none; one that doesn't parse is dropped, so bad art costs the picture
 *  and never the answer. */
const Pictures = Images.optional().catch(undefined);
const Link = z.string().optional().catch(undefined);

/** A ranked row: an artist, a track or an album, its plays and minutes.
 *  `artist` is a track's or an album's first credited artist. */
export const MusicEntry = z.object({
	name: Name,
	artist: Name.optional(),
	plays: Count,
	minutes: Count,
	/** A track's or an album's cover. */
	album_images: Pictures,
	/** The artist's photo. */
	artist_images: Pictures,
	url: Link,
});
export type MusicEntry = z.infer<typeof MusicEntry>;

/** wrapped(year): the year's totals and top fives. */
export const Wrapped = z.object({
	year: Year,
	/** The first and last days with data in the year (`from` is Jan 1 with none). */
	from: IsoDay,
	through: IsoDay,
	/** The history starts on or before Jan 1 of the year. */
	complete: z.boolean(),
	/** The first local day of the whole history; null when it's empty.
	 *  Optional: a scrobbler from before the contract added it omits it. */
	since: IsoDay.nullable().optional(),
	minutes: Count,
	plays: Count,
	/** Distinct artists, features counted. */
	artists: Count,
	/** Artists first heard in the year. */
	new_artists: Count,
	top_artists: z.array(MusicEntry).max(5),
	top_tracks: z.array(MusicEntry).max(5),
	top_album: MusicEntry.nullable(),
	/** The share of minutes in local hours 0–4. */
	late_night_share: Share,
	/** The hour with the most minutes; null with no plays. */
	peak_hour: Hour.nullable(),
});
export type Wrapped = z.infer<typeof Wrapped>;

/** A period: a year, a month ("YYYY-MM"), inclusive local days, or all time. */
export const MusicPeriod = z.union([
	z.object({ year: Year }).strict(),
	z.object({ month: Month }).strict(),
	z.object({ from: IsoDay, to: IsoDay }).strict(),
	z.literal("all"),
]);
export type MusicPeriod = z.infer<typeof MusicPeriod>;

/** stats(q): one structured question. "total" is a kind only with count. */
export const StatsQuery = z
	.object({
		metric: z.enum(STATS_METRICS),
		kind: z.enum([...MUSIC_KINDS, "total"]),
		period: MusicPeriod,
		artist: z.string().trim().min(1).max(200).optional(),
		track: z.string().trim().min(1).max(200).optional(),
		/** 1–20, default 5; top only. */
		limit: z.number().int().min(1).max(20).optional(),
	})
	.strict()
	.refine((q) => q.kind !== "total" || q.metric === "count", { message: 'kind "total" goes only with metric "count"' })
	.refine((q) => typeof q.period !== "object" || !("from" in q.period) || q.period.from <= q.period.to, { message: "period.from is on or before period.to" });
export type StatsQuery = z.infer<typeof StatsQuery>;

/** A first or last play: its day and what it was. */
const Heard = z.object({ day: IsoDay, name: Name, artist: Name.optional() });

export const StatsResult = z.object({
	metric: z.enum(STATS_METRICS),
	kind: z.enum([...MUSIC_KINDS, "total"]),
	/** The resolved period, local days. */
	from: IsoDay,
	to: IsoDay,
	/** The history covers `from`. */
	complete: z.boolean(),
	/** The first local day of the whole history; null when it's empty.
	 *  Optional: a scrobbler from before the contract added it omits it. */
	since: IsoDay.nullable().optional(),
	rows: z.array(MusicEntry).max(20).optional(),
	plays: Count.optional(),
	minutes: Count.optional(),
	first: Heard.nullable().optional(),
	last: Heard.nullable().optional(),
});
export type StatsResult = z.infer<typeof StatsResult>;

/** moments(q): year defaults to the current local year, kinds to all five,
 *  limit (1–10) to 3. */
export const MomentsQuery = z
	.object({
		year: Year.optional(),
		kinds: z.array(z.enum(MOMENT_KINDS)).min(1).max(MOMENT_KINDS.length).optional(),
		limit: z.number().int().min(1).max(10).optional(),
	})
	.strict();
export type MomentsQuery = z.infer<typeof MomentsQuery>;

export const Moments = z.object({
	year: Year,
	from: IsoDay,
	to: IsoDay,
	complete: z.boolean(),
	/** The first local day of the whole history; null when it's empty.
	 *  Optional: a scrobbler from before the contract added it omits it. */
	since: IsoDay.nullable().optional(),
	/** Artists first heard in the year, with ≥5 plays in it. */
	discoveries: z.array(z.object({ name: Name, plays: Count, minutes: Count, first_day: IsoDay, artist_images: Pictures, url: Link })).optional(),
	/** The longest runs of days with a play, per artist; a run may start the year before. */
	streaks: z.array(z.object({ name: Name, days: z.number().int().min(1), from: IsoDay, to: IsoDay })).optional(),
	/** The Monday-started week one track took the biggest share of. */
	obsession: z.object({ track: Name, artist: Name, week_of: IsoDay, plays: Count, share: Share, album_images: Pictures, url: Link }).nullable().optional(),
	/** Artists back after a gap of 180 days or more. */
	comebacks: z.array(z.object({ name: Name, gap_days: Count, back_day: IsoDay, plays_after: Count, artist_images: Pictures, url: Link })).optional(),
	/** As in wrapped, with the minutes in each local hour. */
	late_night: z.object({ share: Share, peak_hour: Hour.nullable(), hours: z.array(z.number().min(0)).length(24) }).optional(),
});
export type Moments = z.infer<typeof Moments>;

/** history(q): a track by its Spotify id, else by name with its artist. */
export const HistoryQuery = z
	.object({
		track_id: z.string().regex(/^[0-9A-Za-z]{10,30}$/).optional(),
		track: z.string().trim().min(1).max(300).optional(),
		artist: z.string().trim().min(1).max(300),
		year: Year.optional(),
	})
	.strict()
	.refine((q) => q.track_id !== undefined || q.track !== undefined, { message: "history needs track_id or track" });
export type HistoryQuery = z.infer<typeof HistoryQuery>;

export const History = z.object({
	/** The first local day of the whole history; null when it's empty.
	 *  Optional: a scrobbler from before the contract added it omits it. */
	since: IsoDay.nullable().optional(),
	/** The track, all time; null when never heard. */
	track: z.object({ plays: Count, first_day: IsoDay, last_day: IsoDay }).nullable(),
	/** The artist: all-time plays, first heard, and their rank by plays in `year`. */
	artist: z.object({ plays: Count, first_day: IsoDay, rank_year: z.number().int().min(1).nullable(), year: Year }).nullable(),
});
export type History = z.infer<typeof History>;
