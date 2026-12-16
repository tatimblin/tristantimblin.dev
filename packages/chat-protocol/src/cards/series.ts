// kind "series" v1: numbers over time, any topic. `line` draws each series
// as its own small line, on its own scale (several are small multiples, a
// row each: its name, the line, its gain); `columns` draws one series as a
// column of squares a point, out of `target` when it has one (planned days
// in a week). An optional headline and a few stats sit over them; the
// caption is the dates the points cover.
//
//   ╭┄ gym · lifts, last 6 months ┄┄┄┄┄┄┄┄┄╮     ╭┄ gym · last 8 weeks ┄┄┄┄┄┄┄┄┄┄╮
//   ┆ bench press  ___.--'‾‾•     +40 lb   ┆     ┆ 3.9 days a week   30/40       ┆
//   ┆ barbell                    185 → 225 ┆     ┆ ■ ■ ■ · ■ ■ ■ ■               ┆
//   ┆ squat        __.--'‾‾‾•     +50 lb   ┆     ┆ ■ ■ ■ ■ ■ · ■ ■               ┆
//   ┆ Jun 23 – Dec 13                      ┆     ┆ 19 26 2 9 16 23 30 7          ┆
//   ╰┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄╯     ╰┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄╯

import * as z from "zod/mini";
import { shortDate } from "../format";
import { defineCard } from "./define";
import { IsoDate, WidgetName } from "./schema";

const Line = z.string().check(z.minLength(1));

/** The most squares a column draws. */
export const MAX_SQUARES = 14;

/** A figure as said: "3.9" "days a week". */
export const Headline = z.object({ display: Line, unit: z.optional(Line) });
/** A secondary figure: "30/40" "planned days". */
export const Stat = z.object({ label: Line, display: Line });

/** A point: its day and its value. */
export const Point = z.object({ x: IsoDate, y: z.number() });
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

export const SeriesData = z
	.object({
		name: WidgetName,
		/** "gym · lifts, last 6 months". */
		title: Line,
		headline: z.optional(Headline),
		stats: z.optional(z.array(Stat).check(z.maxLength(3))),
		series: z.array(Series).check(z.minLength(1), z.maxLength(6)),
		mode: z.enum(["line", "columns"]),
		/** columns: the squares a column has room for (5 planned days). */
		target: z.optional(z.number().check(z.int(), z.positive(), z.maximum(MAX_SQUARES))),
		/** The dates only: "Jun 23 – Dec 13". */
		caption: Line,
	})
	.check(
		// Columns are one series of whole counts, small enough to stack.
		z.refine(
			(d) =>
				d.mode === "line" ||
				(d.series.length === 1 && d.series[0]!.points.every((p) => Number.isInteger(p.y) && p.y >= 0 && p.y <= MAX_SQUARES)),
			"columns: one series of whole counts, 0 to 14",
		),
		z.refine((d) => d.mode === "columns" || d.target === undefined, "target: columns only"),
	);
export type SeriesData = z.infer<typeof SeriesData>;

/** A number as said: whole, or to one place. */
export const num = (n: number) => String(Math.round(n * 10) / 10);

/** The squares each column has: the target, or the tallest column. */
export const columnHeight = (d: Pick<SeriesData, "series" | "target">) => Math.max(d.target ?? 0, ...d.series[0]!.points.map((p) => p.y));

/** A line's change as said: its gain, else its first and last values: "185 to 225 (+40 lb)", "3 to 5". */
export function lineChange(s: Series): string {
	if (s.gain) return `${s.gain.from} to ${s.gain.to} (${s.gain.display})`;
	const first = s.points[0]!.y;
	const last = s.points.at(-1)!.y;
	return s.points.length > 1 ? `${num(first)} to ${num(last)}` : num(first);
}

/** What a series says to a screen reader, and in the text: "bench press,
 *  barbell: 185 to 225 (+40 lb)"; a column series its points, "Oct 19 4 of
 *  5, Oct 26 3 of 5". */
export function seriesWords(s: Series, d: Pick<SeriesData, "mode" | "target">): string {
	const name = s.sub ? `${s.label}, ${s.sub}` : s.label;
	if (d.mode === "line") return `${name}: ${lineChange(s)}`;
	const of = d.target ? ` of ${d.target}` : "";
	return `${name}: ${s.points.map((p) => `${shortDate(p.x)} ${num(p.y)}${of}`).join(", ")}`;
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
			...d.series.map((s) => seriesWords(s, d)),
			d.caption,
		].join(". "),
});
