// kind "tally" v1: one count over a period (days at the gym this week, rides
// last month, commits in the last 7 days, plays this year), its unit, the
// window the source really covered, and optionally a like-for-like
// comparison, a target and a few secondary figures. The generic count card:
// lifting's count view and the code tool draw it (worker/src/capabilities/counts.ts).
//
// The count is kept twice: `value`, a number the page can draw from, and
// `display`, the same figure formatted (format.ts), which the text,
// the model and the number check all read, so they agree word for word.
//
// The window is what the source covered, not what was asked: a week of
// gym through yesterday, a rolling 7 days for code or music, a month the
// ride log has gaps in. `rolling` says it isn't a calendar span; `partial`
// that the period isn't over; `exact` false that the figure takes in days
// outside it (or misses some).
//
//   ╭┄ gym · this week ┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄╮
//   ┆ 3 days trained                 ┆   (unit "day(s) trained")
//   ┆ Dec 7 – Dec 13, through Dec 11 ┆
//   ┆ planned 4                      ┆
//   ┆ last week 4 (1 fewer)          ┆
//   ┆ workouts 3 · work sets 52      ┆
//   ╰┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄╯

import * as z from "zod/mini";
import { shortDate } from "../format";
import { defineCard } from "./define";
import { HttpsUrl, StatFigure, WidgetName, Window } from "./schema";

export const TallyData = z.object({
	name: z.optional(WidgetName),
	/** "gym · this week". */
	title: z.string().check(z.minLength(1)),
	/** What's counted: "days trained", "rides", "commits", "plays". */
	metric: z.string().check(z.minLength(1)),
	value: z.number().check(z.nonnegative()),
	/** `value` as said: "3", "41.2", "1,204". */
	display: z.string().check(z.minLength(1)),
	unit: z.object({ one: z.string().check(z.minLength(1)), other: z.string().check(z.minLength(1)) }),
	window: Window,
	/** False when the figure takes in days outside the window or misses
	 *  some (gaps in the ride log). */
	exact: z._default(z.boolean(), true),
	/** The same measure over a like-for-like period before: never a partial
	 *  period against a whole one. `delta` is value less compare.value. */
	compare: z.optional(z.object({ label: z.string().check(z.minLength(1)), value: z.number().check(z.nonnegative()), display: z.string().check(z.minLength(1)), delta: z.number() })),
	/** A goal for the window: the gym plan's days. */
	target: z.optional(z.object({ label: z.string().check(z.minLength(1)), value: z.number().check(z.nonnegative()), display: z.string().check(z.minLength(1)) })),
	items: z.optional(z.array(StatFigure).check(z.maxLength(4))),
	caption: z.optional(z.string().check(z.minLength(1))),
	href: z.optional(HttpsUrl),
});
export type TallyData = z.infer<typeof TallyData>;
/** "day" or "days", for a value. */
export const unitFor = (d: Pick<TallyData, "value" | "unit">) => (d.value === 1 ? d.unit.one : d.unit.other);

/** The metric, when the unit doesn't already say it ("rides" after "rides" doesn't repeat). */
export const metricAfter = (d: Pick<TallyData, "metric" | "unit">) => (d.metric === d.unit.one || d.metric === d.unit.other ? "" : d.metric);

/** "Dec 7 – Dec 13, through Dec 11" (rolling, not exact: said). A span
 *  across years says them: "Jun 7, 2022 – Dec 15, 2026". */
export function windowLine(d: Pick<TallyData, "window" | "exact">): string {
	const w = d.window;
	const years = w.from.slice(0, 4) !== w.to.slice(0, 4);
	const day = (date: string) => (years ? `${shortDate(date)}, ${date.slice(0, 4)}` : shortDate(date));
	const span = w.from === w.to ? shortDate(w.from) : `${day(w.from)} – ${day(w.to)}`;
	const parts = [span];
	if (w.partial && w.through < w.to) parts.push(`through ${shortDate(w.through)}`);
	if (w.rolling) parts.push("rolling");
	if (!d.exact) parts.push("not exact");
	return parts.join(", ");
}

/** "1 more", "2 fewer", "the same". */
export const deltaWords = (delta: number, display = (n: number) => String(n)) =>
	delta === 0 ? "the same" : `${display(Math.abs(delta))} ${delta > 0 ? "more" : "fewer"}`;

/** The figures under the headline, as label and value: the target, the
 *  comparison ("204 (35 fewer)" over "the 30 days before"), then the items. */
export const tallyFigures = (d: Pick<TallyData, "target" | "compare" | "items">) => [
	...(d.target ? [{ label: d.target.label, value: d.target.display }] : []),
	...(d.compare ? [{ label: d.compare.label, value: `${d.compare.display} (${deltaWords(d.compare.delta)})` }] : []),
	...(d.items ?? []),
];

/** The line under the figures: the window, after the metric when there is
 *  one to say: "commits · Nov 18 – Dec 17, rolling". */
export const windowWords = (metric: string | undefined, d: Pick<TallyData, "window" | "exact">) => [metric, windowLine(d)].filter(Boolean).join(" · ");

/** tally@1's window line: the metric only when the unit doesn't say it. */
export const tallyWindow = (d: Pick<TallyData, "metric" | "unit" | "window" | "exact">) => windowWords(metricAfter(d), d);

export const tally = defineCard({
	kind: "tally",
	v: 1,
	schema: TallyData,
	// "gym · this week: 3 days trained (Dec 7 – Dec 13, through Dec 11). planned: 4. last week: 4 (1 fewer). workouts: 3, work sets: 52"
	text: (d) => {
		let s = `${d.title}: ${d.display} ${unitFor(d)}${metricAfter(d) ? ` (${metricAfter(d)})` : ""}`;
		s += ` (${windowLine(d)})`;
		if (d.target) s += `. ${d.target.label}: ${d.target.display}`;
		if (d.compare) s += `. ${d.compare.label}: ${d.compare.display} (${deltaWords(d.compare.delta)})`;
		if (d.items?.length) s += `. ${d.items.map((i) => `${i.label}: ${i.value}`).join(", ")}`;
		if (d.caption) s += `. ${d.caption}`;
		return s;
	},
});
