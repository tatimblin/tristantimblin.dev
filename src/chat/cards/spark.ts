// A small line, hand-drawn in SVG (no chart library): the points to scale
// between their own lowest and highest, placed by day so a missed week is a
// gap, over a dashed baseline, a dot at the newest. Stretched to its box
// (preserveAspectRatio none), so its strokes don't scale (vector-effect)
// and the dot is a zero-length segment with a round cap, a circle at any
// stretch. chat.css colours it. Used by series@1 and body@1; the geometry
// is its own function so the catalogue's build-time twin draws the same.
// Bars (the chart part's bars mode) share the box and the baseline: a bar
// a point in even slots, up from zero on the series' own scale, a zero a
// stub on the baseline (BarGraph's rule); a mark tints its bar as the
// grid's glyph does (chat.css).

import type { Point } from "@whois/chat-protocol/cards/series";

type Mark = NonNullable<Point["mark"]>;

/** The viewBox: wide and short; the box sets the real size. */
export const SPARK_W = 100;
export const SPARK_H = 30;
/** Room above the top and below the bottom, for the stroke and the dot. */
const PAD = 3;

const day = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 86_400_000;
const n2 = (n: number) => String(Math.round(n * 100) / 100);

/** The line's points ("x,y x,y"), its newest point's dot (a path) and the baseline's y. */
export function sparkGeometry(points: readonly Point[]): { line: string; dot: string; base: string } {
	const ys = points.map((p) => p.y);
	const lo = Math.min(...ys);
	const span = Math.max(...ys) - lo;
	const first = day(points[0]!.x);
	const days = day(points.at(-1)!.x) - first;
	const xy = points.map((p) => {
		// One point, or one day: at the right end. A flat line: at mid-height.
		const x = days > 0 ? ((day(p.x) - first) / days) * SPARK_W : SPARK_W;
		const y = span > 0 ? SPARK_H - PAD - ((p.y - lo) / span) * (SPARK_H - 2 * PAD) : SPARK_H / 2;
		return `${n2(x)},${n2(y)}`;
	});
	return { line: xy.join(" "), dot: `M${xy.at(-1)}h0`, base: String(SPARK_H - PAD) };
}

/** W and L tint as the grid's on and miss. */
const STATE: Partial<Record<Mark, Mark>> = { W: "on", L: "miss" };

/** Each bar's box (x, y, width, height) and its mark as a state, and the
 *  baseline's y (zero's). */
export function barsGeometry(points: readonly Point[]): { bars: { x: string; y: string; w: string; h: string; state?: Mark }[]; base: string } {
	const ys = points.map((p) => p.y);
	const lo = Math.min(0, ...ys);
	const span = Math.max(0, ...ys) - lo;
	const at = (v: number) => (span > 0 ? SPARK_H - PAD - ((v - lo) / span) * (SPARK_H - 2 * PAD) : SPARK_H - PAD);
	const zero = at(0);
	const slot = SPARK_W / points.length;
	const w = Math.min(slot * 0.6, 5);
	const bars = points.map((p, i) => {
		const y = at(p.y);
		const [top, bottom] = p.y < 0 ? [zero, Math.max(y, zero + 1)] : [Math.min(y, zero - 1), zero];
		return { x: n2(slot * (i + 0.5) - w / 2), y: n2(top), w: n2(w), h: n2(bottom - top), ...(p.mark ? { state: STATE[p.mark] ?? p.mark } : {}) };
	});
	return { bars, base: n2(zero) };
}

const NS = "http://www.w3.org/2000/svg";
function s(tag: string, attrs: Record<string, string>, ...kids: Element[]): SVGElement {
	const n = document.createElementNS(NS, tag);
	for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
	n.append(...kids);
	return n;
}

/** The box, an image named `label`, its baseline at `base`. */
const box = (label: string, cls: string, base: string, ...kids: Element[]) =>
	s(
		"svg",
		{ class: cls, viewBox: `0 0 ${SPARK_W} ${SPARK_H}`, preserveAspectRatio: "none", role: "img", "aria-label": label },
		s("line", { class: "chat-spark__base", x1: "0", x2: String(SPARK_W), y1: base, y2: base, "vector-effect": "non-scaling-stroke" }),
		...kids,
	);

/** The line as an image named `label`. */
export function spark(points: readonly Point[], label: string, cls = "chat-spark"): SVGElement {
	const g = sparkGeometry(points);
	return box(
		label,
		cls,
		g.base,
		s("polyline", { class: "chat-spark__line", points: g.line, fill: "none", "vector-effect": "non-scaling-stroke" }),
		s("path", { class: "chat-spark__dot", d: g.dot, "vector-effect": "non-scaling-stroke" }),
	);
}

/** The bars as an image named `label`. */
export function bars(points: readonly Point[], label: string, cls = "chat-spark"): SVGElement {
	const g = barsGeometry(points);
	return box(
		label,
		cls,
		g.base,
		...g.bars.map((b) => s("rect", { class: `chat-spark__bar${b.state ? ` is-${b.state}` : ""}`, x: b.x, y: b.y, width: b.w, height: b.h, "vector-effect": "non-scaling-stroke" })),
	);
}
