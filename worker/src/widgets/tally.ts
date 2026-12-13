// kind "tally" v1: one count over a period (days at the gym this week, rides
// last month, commits in the last 7 days, plays this year), its unit, the
// window the source really covered, and optionally a like-for-like
// comparison, a target and a few secondary figures. The generic card the
// `activity` tool draws for every source.
//
// The count is kept twice: `value`, a number the page can draw from, and
// `display`, the same figure formatted (core/format.ts), which the text,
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

import { z } from "zod";
import { shortDate } from "../core/format";
import { HttpsUrl } from "../core/url";
import { cells, frame, inner, pad, rowCells, truncate, type Row } from "./ansi";
import { defineWidget } from "./define";
import { StatFigure, WidgetName } from "./stat";

export const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** The span a figure covers. */
export const Window = z.object({
	/** As said: "this week", "the last 7 days", "November 2026". */
	label: z.string().min(1),
	/** The first and last days of the span the figure is for. */
	from: IsoDate,
	to: IsoDate,
	/** The last day the source has (hevy: yesterday). Before `to` when the
	 *  period isn't over. */
	through: IsoDate,
	/** A rolling span (the last 7 days), not a calendar one. */
	rolling: z.boolean(),
	/** The period isn't over: the figure is so far. */
	partial: z.boolean(),
});
export type Window = z.infer<typeof Window>;

export const TallyData = z.object({
	name: WidgetName.optional(),
	/** "gym · this week". */
	title: z.string().min(1),
	/** What's counted: "days trained", "rides", "commits", "plays". */
	metric: z.string().min(1),
	value: z.number().nonnegative(),
	/** `value` as said: "3", "41.2", "1,204". */
	display: z.string().min(1),
	unit: z.object({ one: z.string().min(1), other: z.string().min(1) }),
	window: Window,
	/** False when the figure takes in days outside the window or misses
	 *  some (gaps in the ride log). */
	exact: z.boolean().default(true),
	/** The same measure over a like-for-like period before: never a partial
	 *  period against a whole one. `delta` is value less compare.value. */
	compare: z.object({ label: z.string().min(1), value: z.number().nonnegative(), display: z.string().min(1), delta: z.number() }).optional(),
	/** A goal for the window: the gym plan's days. */
	target: z.object({ label: z.string().min(1), value: z.number().nonnegative() }).optional(),
	items: z.array(StatFigure).max(4).optional(),
	/** Per-day or per-week values, for drawing later. */
	series: z.array(z.object({ label: z.string().min(1), value: z.number() })).max(31).optional(),
	caption: z.string().min(1).optional(),
	href: HttpsUrl.optional(),
});
export type TallyData = z.infer<typeof TallyData>;
export type TallyInput = z.input<typeof TallyData>;

/** "day" or "days", for a value. */
export const unitFor = (d: Pick<TallyData, "value" | "unit">) => (d.value === 1 ? d.unit.one : d.unit.other);

/** The metric, when the unit doesn't already say it ("rides" after "rides" doesn't repeat). */
const metricAfter = (d: Pick<TallyData, "metric" | "unit">) => (d.metric === d.unit.one || d.metric === d.unit.other ? "" : d.metric);

/** "Dec 7 – Dec 13, through Dec 11" (rolling, not exact: said). */
export function windowLine(d: Pick<TallyData, "window" | "exact">): string {
	const w = d.window;
	const span = w.from === w.to ? shortDate(w.from) : `${shortDate(w.from)} – ${shortDate(w.to)}`;
	const parts = [span];
	if (w.partial && w.through < w.to) parts.push(`through ${shortDate(w.through)}`);
	if (w.rolling) parts.push("rolling");
	if (!d.exact) parts.push("not exact");
	return parts.join(", ");
}

/** "1 more", "2 fewer", "the same". */
export const deltaWords = (delta: number, display = (n: number) => String(n)) =>
	delta === 0 ? "the same" : `${display(Math.abs(delta))} ${delta > 0 ? "more" : "fewer"}`;

export const tally = defineWidget({
	kind: "tally",
	v: 1,
	schema: TallyData,
	// "gym · this week: 3 days trained (Dec 7 – Dec 13, through Dec 11). planned: 4. last week: 4 (1 fewer). workouts: 3, work sets: 52"
	text: (d) => {
		let s = `${d.title}: ${d.display} ${unitFor(d)}${metricAfter(d) ? ` (${metricAfter(d)})` : ""}`;
		s += ` (${windowLine(d)})`;
		if (d.target) s += `. ${d.target.label}: ${d.target.value}`;
		if (d.compare) s += `. ${d.compare.label}: ${d.compare.display} (${deltaWords(d.compare.delta)})`;
		if (d.items?.length) s += `. ${d.items.map((i) => `${i.label}: ${i.value}`).join(", ")}`;
		if (d.caption) s += `. ${d.caption}`;
		return s;
	},
	ansi: (d, ctx) => {
		const room = inner(ctx);
		const sep = ctx.unicode ? " · " : " / ";
		const rows: Row[] = [[{ text: d.display, tone: "bold", href: d.href }, { text: ` ${unitFor(d)}` }, ...(metricAfter(d) ? [{ text: ` ${metricAfter(d)}`, tone: "dim" as const }] : [])]];
		rows.push([{ text: windowLine(d), tone: "dim" }]);
		if (d.target) rows.push([{ text: d.target.label, tone: "dim" }, { text: ` ${d.target.value}` }]);
		if (d.compare) rows.push([{ text: d.compare.label, tone: "dim" }, { text: ` ${d.compare.display}` }, { text: ` (${deltaWords(d.compare.delta)})`, tone: "dim" }]);
		if (d.items?.length) {
			const one: Row = d.items.flatMap((it, i) => [...(i ? [{ text: sep, tone: "dim" as const }] : []), { text: it.label, tone: "dim" as const }, { text: ` ${it.value}` }]);
			if (rowCells(one) <= room) rows.push(one);
			else {
				const lw = Math.min(Math.max(...d.items.map((i) => cells(i.label))), Math.floor(room / 2));
				for (const it of d.items) rows.push([{ text: pad(truncate(it.label, lw, ctx.unicode), lw), tone: "dim" }, { text: `  ${it.value}` }]);
			}
		}
		if (d.caption) rows.push([{ text: d.caption, tone: "dim" }]);
		return frame(d.title, rows, ctx);
	},
});
