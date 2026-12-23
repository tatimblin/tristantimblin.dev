// A small chart in dots, no chart library. A line is the ground under it,
// filled with dots: each point holds its level across its own column, so
// nothing is drawn between two readings that wasn't read. Bars are columns
// up from zero, a dot apart; a zero is one dot. A missed week is an
// empty column in both.
//
// THE SCALE (`levels`) is whole rows of dots, and the data's own: when its
// values sit on a grid of few enough steps (5 lb plates), a step is the same
// number of rows everywhere, so equal rises look equal. Otherwise the range
// is the full height, to the row. chat.css colours the dots and sets their tile.

import { h } from "@whois/design-system/dom";
import type { Point, Series } from "@whois/chat-protocol/cards/series";

/** A dot and the gap after it, in CSS px (chat.css --dots), and the chart's height in them. */
const DOT = 3;
const ROWS = 12;
/** The most columns a line by day gets, each a dot wide or more on a phone; readings that share one draw the highest. */
const MAX_COLS = 40;

/** Each value's height over `lo`, in rows. A line keeps one row of ground under its lowest. */
export function levels(ys: readonly number[], zero = false): { at: (y: number) => number; lo: number } {
	const all = [...new Set(zero ? [0, ...ys] : ys)].sort((a, b) => a - b);
	const lo = all[0]!;
	const span = all.at(-1)! - lo;
	const ground = zero ? 0 : 1;
	const rows = ROWS - ground;
	if (!span) return { at: () => (zero ? 0 : ROWS / 2), lo };
	const step = Math.min(...all.slice(1).map((v, i) => v - all[i]!));
	const n = span / step;
	// On the data's own grid: every value a whole number of its smallest step.
	const even = n < rows + 0.5 && all.every((v) => Math.abs((v - lo) / step - Math.round((v - lo) / step)) < 1e-6);
	const each = even ? Math.floor(rows / Math.round(n)) : 0;
	return { at: (y) => ground + (even ? Math.round((y - lo) / step) * each : Math.round(((y - lo) / span) * rows)), lo };
}

const day = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 86_400_000;

/** Each point's column, and how many there are: one a point when they come
 *  evenly (weeks, months), else by day, so a missed week is a gap. */
export function columns(points: readonly Point[]): { col: number[]; n: number } {
	const xs = points.map((p) => day(p.x));
	const gaps = xs.slice(1).map((x, i) => x - xs[i]!);
	const least = Math.max(1, Math.min(...gaps));
	if (!gaps.length || Math.max(...gaps) < least * 1.5) return { col: points.map((_, i) => i), n: points.length };
	const days = xs.at(-1)! - xs[0]!;
	const n = Math.min(MAX_COLS, Math.round(days / least) + 1);
	return { col: xs.map((x) => Math.round(((x - xs[0]!) / days) * (n - 1))), n };
}

/** The ground under the line, as the --edge chat.css cuts from a box of dots:
 *  every side on a whole dot, whatever the box's width, and cut in the middle
 *  of the gap before it, so a box between two pixels never shows a sliver. */
export function areaEdge(points: readonly Point[]): string {
	const { at } = levels(points.map((p) => p.y));
	const { col, n } = columns(points);
	const top = new Map<number, number>();
	points.forEach((p, i) => top.set(col[i]!, Math.max(top.get(col[i]!) ?? 0, at(p.y))));
	const x = (c: number) => `calc(round(down,${Math.round((c / n) * 1e4) / 100}cqw,${DOT}px) - .5px)`;
	const edge: string[] = [];
	let end = 0;
	for (const [c, rows] of top) {
		// After a gap it comes up from the floor again.
		if (c !== end) edge.push(`${x(end)} 100%`, `${x(c)} 100%`);
		const y = `${(ROWS - rows) * DOT - 0.5}px`;
		end = c + 1;
		edge.push(`${x(c)} ${y}`, `${x(end)} ${y}`);
	}
	return `--edge:polygon(${x(0)} 100%,${edge.join()},${x(n)} 100%)`;
}

/** The line as an image named `label`. */
export const area = (points: readonly Point[], label: string): Element =>
	h("div", { class: "chat-area", role: "img", "aria-label": label, style: areaEdge(points) });

/** W and L tint as the grid's on and miss. */
const STATE: Partial<Record<string, string>> = { W: "on", L: "miss" };

/** Each bar's class, its height and how far under zero it hangs, in px; and the box's style: how many, and the room under zero. */
export function barsGeometry(points: readonly Point[]) {
	const { at, lo } = levels(points.map((p) => p.y), true);
	const zero = at(0);
	const bars = points.map((p) => {
		const v = at(p.y) - zero;
		// Down to the last dot, without the gap after it.
		const px = Math.max(1, Math.abs(v)) * DOT - 1;
		return {
			cls: `chat-bars__bar is-${p.y ? (STATE[p.mark ?? "on"] ?? p.mark ?? "on") : "off"}`,
			style: p.y ? `block-size:${px}px${p.y < 0 ? `;margin-block-end:${-px}px` : ""}` : undefined,
		};
	});
	return { bars, style: `--bars:${bars.length}${lo < 0 ? `;padding-block-end:${zero * DOT}px` : ""}` };
}

/** A stack's tallest bar, in dots. */
const STACK_ROWS = 24;

/** A stacked chart's bars, a month each: how many rows of dots each series
 *  takes, from the first up. One with anything has a row at least. `bars` is
 *  how many there are, for the box round them and their labels. */
export function stackGeometry(series: readonly Series[]): { cols: number[][]; bars: string; style: string } {
	const months = series[0]!.points.map((_, i) => series.map((s) => s.points[i]!.y));
	const max = Math.max(1, ...months.map((ys) => ys.reduce((a, b) => a + b, 0)));
	const cols = months.map((ys) => {
		let sum = 0;
		let top = 0;
		return ys.map((y) => {
			sum += y;
			const from = top;
			if (y) top = Math.max(from + 1, Math.round((sum / max) * STACK_ROWS));
			return top - from;
		});
	});
	const rows = Math.max(1, ...cols.map((c) => c.reduce((a, b) => a + b, 0)));
	return { cols, bars: `--bars:${cols.length}`, style: `block-size:${rows * DOT}px` };
}

/** The stacked bars as an image named `label`, over their `axis`; a month
 *  with none is one dot. */
export function stacked(series: readonly Series[], label: string, axis: Element): Element {
	const g = stackGeometry(series);
	return h(
		"div",
		{ class: "chat-stack", style: g.bars },
		h(
			"div",
			{ class: "chat-bars", role: "img", "aria-label": label, style: g.style },
			...g.cols.map((c) =>
				c.some(Boolean)
					? h("span", { class: "chat-bars__stack" }, ...c.map((n, i) => (n ? h("span", { class: `chat-shade is-${i}`, style: `block-size:${n * DOT}px` }) : null)))
					: h("span", { class: "chat-bars__bar is-off" }),
			),
		),
		axis,
	);
}

/** The bars as an image named `label`. */
export function bars(points: readonly Point[], label: string): Element {
	const g = barsGeometry(points);
	return h(
		"div",
		{ class: "chat-bars", role: "img", "aria-label": label, style: g.style },
		...g.bars.map((b) => h("span", { class: b.cls, ...(b.style ? { style: b.style } : {}) })),
	);
}
