// kind "series" v1: numbers over time, any topic: each series its own small
// line, on its own scale (several are small multiples, a row each: its name,
// the line, its gain). An optional headline and a few stats sit over them;
// the caption is the dates the points cover.
//
//   ╭┄ gym · lifts, last 6 months ┄┄┄┄┄┄┄┄┄╮
//   ┆ bench press  ___.--'‾‾•     +40 lb   ┆
//   ┆ barbell                    185 → 225 ┆
//   ┆ squat        __.--'‾‾‾•     +50 lb   ┆
//   ┆ Jun 23 – Dec 13                      ┆
//   ╰┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄╯

import * as z from "zod/mini";
import { defineCard } from "./define";
import { IsoDate, WidgetName } from "./schema";

const Line = z.string().check(z.minLength(1));

/** A figure as said: "225" "lb". */
export const Headline = z.object({ display: Line, unit: z.optional(Line) });
/** A secondary figure: "188 × 6" "best set". */
export const Stat = z.object({ label: Line, display: Line });

/** A grid cell's state (./calendar.ts): on; meant to be and wasn't; off;
 *  today, not yet on; to come. Here, as calendar imports this file. */
export const DAY_STATES = ["on", "miss", "off", "today", "future"] as const;
export type DayState = (typeof DAY_STATES)[number];

/** What a bar's mark may say: a cell's state, or a game's W (won, drawn
 *  as on) or L (lost, as miss). */
export const BAR_MARKS = [...DAY_STATES, "W", "L"] as const;

/** A point: its day and its value; drawn as a bar (the chart part's bars
 *  mode), its `mark` tints it. */
export const Point = z.object({ x: IsoDate, y: z.number(), mark: z.optional(z.enum(BAR_MARKS)) });
export type Point = z.infer<typeof Point>;

export const Series = z.object({
	/** "bench press". */
	label: Line,
	/** "barbell". */
	sub: z.optional(Line),
	/** Oldest first. */
	points: z.array(Point).check(z.minLength(1), z.maxLength(60)),
	/** The change over the points as said: "+40 lb", from "185" to "225". */
	gain: z.optional(z.object({ display: Line, from: Line, to: Line })),
});
export type Series = z.infer<typeof Series>;

export const SeriesData = z.object({
	name: WidgetName,
	/** "gym · lifts, last 6 months". */
	title: Line,
	headline: z.optional(Headline),
	stats: z.optional(z.array(Stat).check(z.maxLength(3))),
	series: z.array(Series).check(z.minLength(1), z.maxLength(6)),
	/** Always "line" (a "columns" mode was retired); kept so v1 cards still parse as they were sent. */
	mode: z.literal("line"),
	/** The dates only: "Jun 23 – Dec 13". */
	caption: Line,
});
export type SeriesData = z.infer<typeof SeriesData>;

/** A number as said: whole, or to one place. */
export const num = (n: number) => String(Math.round(n * 10) / 10);

/** A line's change as said: its gain, else its first and last values: "185 to 225 (+40 lb)", "3 to 5". */
export function lineChange(s: Series): string {
	if (s.gain) return `${s.gain.from} to ${s.gain.to} (${s.gain.display})`;
	const first = s.points[0]!.y;
	const last = s.points.at(-1)!.y;
	return s.points.length > 1 ? `${num(first)} to ${num(last)}` : num(first);
}

/** What a series says to a screen reader, and in the text: "bench press,
 *  barbell: 185 to 225 (+40 lb)". */
export function seriesWords(s: Series): string {
	return `${s.sub ? `${s.label}, ${s.sub}` : s.label}: ${lineChange(s)}`;
}

export const series = defineCard({
	kind: "series",
	v: 1,
	schema: SeriesData,
	// "gym · lifts, last 6 months. bench press, barbell: 185 to 225 (+40 lb). squat, barbell: 225 to 275 (+50 lb). Jun 23 – Dec 13"
	text: (d) =>
		[
			d.headline ? `${d.title}: ${d.headline.unit ? `${d.headline.display} ${d.headline.unit}` : d.headline.display}` : d.title,
			...(d.stats?.length ? [d.stats.map((s) => `${s.label}: ${s.display}`).join(", ")] : []),
			...d.series.map((s) => seriesWords(s)),
			d.caption,
		].join(". "),
});
