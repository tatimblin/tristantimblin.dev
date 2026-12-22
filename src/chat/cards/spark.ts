// A small chart in the terminal's cells, no chart library. A line is steps:
// each point holds its level across its own column, a vertical where the
// level changes, a square at the newest. No curve and no slope, so nothing
// is drawn between two readings that wasn't read. Bars are columns up from
// zero, the grid's square wide; a zero is the grid's dot. A missed week is
// an empty column in both.
//
// THE SCALE (`levels`) is the data's own: when its values sit on a grid of
// up to 12 steps (5 lb plates), a step is the same whole number of pixels
// everywhere, so equal rises look equal. Otherwise the range is the full
// height, to the half pixel. chat.css colours and sizes the marks.

import { h } from "@whois/design-system/dom";
import type { Point } from "@whois/chat-protocol/cards/series";

/** The chart's height in CSS px: 12 steps of 2px, 8 of 3px, 6 of 4px. */
export const SPARK_H = 24;
/** The most columns a line by day gets; readings that share one draw its range. */
const MAX_COLS = 72;

/** Each value's height over `lo`, in px. */
export function levels(ys: readonly number[], zero = false): { at: (y: number) => number; lo: number } {
	const all = [...new Set(zero ? [0, ...ys] : ys)].sort((a, b) => a - b);
	const lo = all[0]!;
	const span = all.at(-1)! - lo;
	if (!span) return { at: () => (zero ? 0 : SPARK_H / 2), lo };
	const step = Math.min(...all.slice(1).map((v, i) => v - all[i]!));
	const n = span / step;
	const px = Math.floor(SPARK_H / n);
	// On the data's own grid: every value a whole number of its smallest step.
	if (n < 12.5 && all.every((v) => Math.abs((v - lo) / step - Math.round((v - lo) / step)) < 1e-6)) return { at: (y) => Math.round((y - lo) / step) * px, lo };
	return { at: (y) => Math.round(((y - lo) / span) * SPARK_H * 2) / 2, lo };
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

/** The line as a path of steps in a box `n` wide and SPARK_H tall, and its newest point's square. */
export function stepGeometry(points: readonly Point[]): { d: string; end: string; n: number } {
	const { at } = levels(points.map((p) => p.y));
	const { col, n } = columns(points);
	let d = "";
	points.forEach((p, i) => {
		const x = col[i]!;
		// Beside the last column the pen is at this one's edge: down or up to
		// the level. In the same column it goes back over it. After a gap it lifts.
		const near = i > 0 && x - col[i - 1]! < 2;
		d += `${near ? `H${x}V` : `M${x} `}${SPARK_H - at(p.y)}H${x + 1}`;
	});
	return { d, end: `M${n} ${SPARK_H - at(points.at(-1)!.y)}h0`, n };
}

const NS = "http://www.w3.org/2000/svg";
function s(tag: string, attrs: Record<string, string>, ...kids: Element[]): SVGElement {
	const n = document.createElementNS(NS, tag);
	for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
	n.append(...kids);
	return n;
}

/** The line as an image named `label`, stretched to its box; its strokes don't scale. */
export function spark(points: readonly Point[], label: string): Element {
	const g = stepGeometry(points);
	const path = (cls: string, d: string) => s("path", { class: cls, d, "vector-effect": "non-scaling-stroke" });
	return s(
		"svg",
		{ class: "chat-spark", viewBox: `0 0 ${g.n} ${SPARK_H}`, preserveAspectRatio: "none", role: "img", "aria-label": label },
		path("chat-spark__line", g.d),
		path("chat-spark__end", g.end),
	);
}

/** W and L tint as the grid's on and miss. */
const STATE: Partial<Record<string, string>> = { W: "on", L: "miss" };

/** Each bar's class, its height and how far under zero it hangs, in px; and how far under zero the lowest does. */
export function barsGeometry(points: readonly Point[]) {
	const { at, lo } = levels(points.map((p) => p.y), true);
	const zero = at(0);
	const bars = points.map((p) => {
		const v = at(p.y) - zero;
		return {
			// A lost game with none scored: the dot, in the accent.
			cls: `chat-bars__bar is-${p.y ? (STATE[p.mark ?? "on"] ?? p.mark ?? "on") : "off"}`,
			style: p.y ? `block-size:${Math.max(2, Math.abs(v))}px${v < 0 ? `;margin-block-end:${v}px` : ""}` : p.mark === "L" ? "color:var(--accent)" : undefined,
		};
	});
	return { bars, under: lo < 0 ? zero : 0 };
}

/** The bars as an image named `label`. */
export function bars(points: readonly Point[], label: string): Element {
	const g = barsGeometry(points);
	return h(
		"div",
		{ class: "chat-bars", role: "img", "aria-label": label, ...(g.under ? { style: `padding-block-end:${g.under}px` } : {}) },
		...g.bars.map((b) => h("span", { class: b.cls, ...(b.style ? { style: b.style } : {}) })),
	);
}
