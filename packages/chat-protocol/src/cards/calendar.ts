// kind "calendar" v1: cells in rows, any topic, drawn as the terminal
// would: monospace rows of glyphs, as now playing's progress bar. Rows are
// weeks and columns weekdays by default (the gym's trained and missed
// days, rides, plays), but needn't be: a softball season is a row of
// games. A cell is in a state: on ■ (with an optional intensity), meant to
// be and wasn't □ (miss), off ·, today ▣ (not yet on), still to come ·;
// a `mark` (W, L) takes its glyph's place in its state's colour. A legend
// names on and miss; a few stats and the caption (the dates) under it.
// Its text is the same rows.
//
//   ╭┄ gym · last 4 weeks ┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄╮
//   ┆         M T W T F S S                ┆
//   ┆ Nov 23  · ■ ■ □ ■ ■ ·                ┆
//   ┆ Nov 30  · ■ ■ ■ ■ ■ ·                ┆
//   ┆ Dec 7   · ■ ■ ■ ■ ■ ·                ┆
//   ┆ Dec 14  · ■ ▣ · · · ·                ┆
//   ┆ ■ trained  □ missed                  ┆
//   ┆ 15/16 planned days   2 weeks on plan ┆
//   ┆ Nov 23 – Dec 16                      ┆
//   ╰┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄╯

import * as z from "zod/mini";
import { defineCard } from "./define";
import { WidgetName } from "./schema";
import { Stat } from "./series";

const Line = z.string().check(z.minLength(1));

/** A cell's state: on; meant to be and wasn't; off; today, not yet on; to come. */
export const DAY_STATES = ["on", "miss", "off", "today", "future"] as const;
export type DayState = (typeof DAY_STATES)[number];

/** The most columns a row has. */
export const MAX_CELLS = 16;

/** The columns' heads by default: the weekdays, Monday first. */
export const WEEKDAYS = ["M", "T", "W", "T", "F", "S", "S"] as const;

export const CalendarCell = z.object({
	state: z.enum(DAY_STATES),
	/** How much, 0 to 1, for an `on` cell: its glyph's strength. */
	level: z.optional(z.number().check(z.gte(0), z.lte(1))),
	/** One character drawn in place of the glyph, in the state's colour: "W", "L". */
	mark: z.optional(z.string().check(z.regex(/^\S$/u))),
});
export type CalendarCell = z.infer<typeof CalendarCell>;

export const CalendarRow = z.object({
	/** "Nov 30", "Fall '26". */
	label: Line,
	cells: z.array(CalendarCell).check(z.minLength(1), z.maxLength(MAX_CELLS)),
});
export type CalendarRow = z.infer<typeof CalendarRow>;

/** The grid itself: its heads, its rows and its legend (the grid part,
 *  parts/grid.ts, is these alone). */
export const CALENDAR_GRID = {
	/** The heads over the columns, two characters at most; the weekdays when left out. */
	columns: z.optional(z.array(z.string().check(z.regex(/^\S{1,2}$/u))).check(z.minLength(1), z.maxLength(MAX_CELLS))),
	/** Oldest first. */
	rows: z.array(CalendarRow).check(z.minLength(1), z.maxLength(53)),
	/** What on and miss mean here: "trained", "missed". */
	legend: z.optional(z.array(z.object({ state: z.enum(["on", "miss"]), label: Line })).check(z.maxLength(2))),
};

/** Every row has a cell a column. */
export const cellsFitColumns = z.refine<{ rows: CalendarRow[]; columns?: string[] }>(
	(d) => d.rows.every((r) => r.cells.length === (d.columns ?? WEEKDAYS).length),
	"every row has a cell a column",
);

export const CalendarData = z
	.object({
		name: WidgetName,
		/** "gym · last 4 weeks". */
		title: Line,
		...CALENDAR_GRID,
		stats: z.optional(z.array(Stat).check(z.maxLength(3))),
		/** The dates only: "Nov 23 – Dec 16". */
		caption: Line,
	})
	.check(cellsFitColumns);
export type CalendarData = z.infer<typeof CalendarData>;

/** The heads over the columns. */
export const columnsOf = (d: Pick<CalendarData, "columns">): readonly string[] => d.columns ?? WEEKDAYS;

/** Each state's glyph. */
export const GLYPHS: Record<DayState, string> = { on: "■", miss: "□", off: "·", today: "▣", future: "·" };

/** What a cell shows: its mark, else its state's glyph. */
export const cellGlyph = (c: CalendarCell) => c.mark ?? GLYPHS[c.state];

/** The labels' width in characters: the longest, and two to spare. */
export const labelWidth = (d: Pick<CalendarData, "rows">) => Math.max(...d.rows.map((r) => [...r.label].length)) + 2;

/** The rows as text, a cell two characters wide: the heads, then each row
 *  its label padded to one width: "        M T W T F S S", "Nov 23  · ■ ■ □ ■ ■ ·". */
export function calendarRows(d: Pick<CalendarData, "rows" | "columns">): string[] {
	const width = labelWidth(d);
	const line = (label: string, cells: string[]) => (label.padEnd(width) + cells.map((c) => c.padEnd(2)).join("")).trimEnd();
	return [line("", [...columnsOf(d)]), ...d.rows.map((r) => line(r.label, r.cells.map(cellGlyph)))];
}

/** The legend as text: "■ trained  □ missed". */
export const legendLine = (legend: NonNullable<CalendarData["legend"]>) => legend.map((l) => `${GLYPHS[l.state]} ${l.label}`).join("  ");

/** An `on` cell's strength: its level, kept visible (a quarter at the
 *  least); undefined for full. */
export const cellOpacity = (c: CalendarCell): number | undefined =>
	c.state === "on" && c.level !== undefined && c.level < 1 ? Math.round((0.25 + 0.75 * c.level) * 100) / 100 : undefined;

/** The grid in words: "14 trained, 2 missed". Missed only when there are any. */
export function calendarWords(d: Pick<CalendarData, "rows" | "legend">): string {
	const cells = d.rows.flatMap((r) => r.cells);
	const label = (s: "on" | "miss", dflt: string) => d.legend?.find((l) => l.state === s)?.label ?? dflt;
	const on = cells.filter((x) => x.state === "on").length;
	const miss = cells.filter((x) => x.state === "miss").length;
	return `${on} ${label("on", "on")}${miss ? `, ${miss} ${label("miss", "missed")}` : ""}`;
}

export const calendar = defineCard({
	kind: "calendar",
	v: 1,
	schema: CalendarData,
	// "gym · last 4 weeks", the rows, "■ trained  □ missed", "planned days: 15/16, weeks on plan: 2", "Nov 23 – Dec 16": a line each.
	text: (d) =>
		[
			d.title,
			...calendarRows(d),
			...(d.legend?.length ? [legendLine(d.legend)] : []),
			...(d.stats?.length ? [d.stats.map((s) => `${s.label}: ${s.display}`).join(", ")] : []),
			d.caption,
		].join("\n"),
});
