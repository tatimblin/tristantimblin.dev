// What the build (./hevy.ts, Hevy.astro) and the browser (./client.ts) both
// need: the figure's layers, the weeks chart's geometry, the day a pointer
// is over, and the dates as the card says them. Nothing here imports the
// data, so the client chunk carries none of hevy.json.
import { MONTHS } from "../../lib/format";

/** The figure's layers, one image each over public/hevy/base.webp. */
export const LAYERS = [
	"biceps",
	"triceps",
	"shoulders",
	"chest",
	"traps",
	"lats",
	"abdominals",
	"obliques",
	"glutes",
	"quadriceps",
	"hamstrings",
	"calves",
] as const;
export type Layer = (typeof LAYERS)[number];

// ── Dates ────────────────────────────────────────────────────────────────

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const utc = (date: string) => new Date(`${date}T12:00:00Z`);

/** The calendar date `days` after a "YYYY-MM-DD" date. The fetcher's twin
 *  is tools/lib/ledger.mjs addDays; this one ships to the browser, and src/
 *  has no shared date helper to borrow. */
export function addDays(date: string, days: number): string {
	const d = utc(date);
	d.setUTCDate(d.getUTCDate() + days);
	return d.toISOString().slice(0, 10);
}

/** "9 Oct". */
export const shortDate = (date: string) => `${utc(date).getUTCDate()} ${MONTHS[utc(date).getUTCMonth()]}`;

/** "Wed 3 Dec". */
export const longDate = (date: string) => `${WEEKDAYS[utc(date).getUTCDay()]} ${shortDate(date)}`;

// ── The weeks chart ──────────────────────────────────────────────────────
// One block a week, oldest left, in a viewBox CHART_W × CHART_H that the card
// stretches to its width (the blocks are a silhouette, so a little stretch
// reads the same). Each block's top is cut from one smooth curve through the
// blocks' heights at their centres, so the eight read as one shape with gaps
// in it.

export const CHART_W = 190;
export const CHART_H = 30;
/** The gap between two blocks, in chart units. */
const CHART_GAP = 2.5;
/** The least of the chart's height a week with any effort takes. */
export const CHART_FLOOR = 0.1;
/** A week with none: a sliver, so its place still shows. */
export const CHART_EMPTY = 0.06;

/** Each block's [left, right], in chart units. */
export function slots(n: number): [number, number][] {
	const w = (CHART_W - CHART_GAP * (n - 1)) / n;
	return Array.from({ length: n }, (_, i) => [i * (w + CHART_GAP), i * (w + CHART_GAP) + w]);
}

/** Each week's height, 0–1 of the chart: its share of the most effort,
 *  over the floor. */
export function heights(efforts: readonly number[]): number[] {
	const max = Math.max(0, ...efforts);
	return efforts.map((e) => (e > 0 && max > 0 ? CHART_FLOOR + (1 - CHART_FLOOR) * (e / max) : CHART_EMPTY));
}

/** The silhouette's height (0–1) at x: cosine-eased between the blocks'
 *  centres, flat beyond the first and the last. */
export function heightAt(v: readonly number[], x: number): number {
	const cx = slots(v.length).map(([a, b]) => (a + b) / 2);
	const n = v.length;
	if (!n) return 0;
	if (x <= cx[0]!) return v[0]!;
	if (x >= cx[n - 1]!) return v[n - 1]!;
	const i = cx.findIndex((c, j) => x >= c && x <= cx[j + 1]!);
	const f = (x - cx[i]!) / (cx[i + 1]! - cx[i]!);
	return v[i]! + (v[i + 1]! - v[i]!) * ((1 - Math.cos(Math.PI * f)) / 2);
}

/** A height (0–1) as a y in chart units, never under a sliver. */
const yOf = (h: number) => CHART_H - Math.max(2.5, h * CHART_H);

/** The chart's x for the middle of day `day` (0 = the oldest). */
export function dayX(day: number, n: number): number {
	const [a, b] = slots(n)[Math.floor(day / 7)]!;
	return a + ((b - a) * ((day % 7) + 0.5)) / 7;
}

/** The day (0..last) and week under chart x; a gap belongs to the nearer
 *  block, and a day of the week in progress that has not happened yet is
 *  its last (`last`, by default the newest week's Sunday). */
export function dayAt(x: number, n: number, last = n * 7 - 1): { day: number; week: number } {
	const s = slots(n);
	const cx = Math.min(CHART_W, Math.max(0, x));
	let week = s.findIndex(([, b]) => cx <= b + CHART_GAP / 2);
	if (week < 0) week = n - 1;
	const [a, b] = s[week]!;
	const d = Math.min(6, Math.max(0, Math.floor(((cx - a) / (b - a)) * 7)));
	const day = Math.min(last, week * 7 + d);
	return { day, week: Math.floor(day / 7) };
}

const f2 = (n: number) => String(Math.round(n * 100) / 100);

/** A closed polygon with its corners rounded by r (quadratic curves), as an
 *  SVG path. */
function roundPoly(pts: [number, number][], r: number): string {
	const n = pts.length;
	let d = "";
	for (let i = 0; i < n; i++) {
		const p0 = pts[(i - 1 + n) % n]!;
		const p1 = pts[i]!;
		const p2 = pts[(i + 1) % n]!;
		const v1 = [p0[0] - p1[0], p0[1] - p1[1]] as const;
		const v2 = [p2[0] - p1[0], p2[1] - p1[1]] as const;
		const l1 = Math.hypot(...v1) || 1;
		const l2 = Math.hypot(...v2) || 1;
		const rr = Math.min(r, l1 / 2, l2 / 2);
		const a = [p1[0] + (v1[0] / l1) * rr, p1[1] + (v1[1] / l1) * rr];
		const b = [p1[0] + (v2[0] / l2) * rr, p1[1] + (v2[1] / l2) * rr];
		d += `${i ? "L" : "M"}${f2(a[0]!)} ${f2(a[1]!)}Q${f2(p1[0])} ${f2(p1[1])} ${f2(b[0]!)} ${f2(b[1]!)}`;
	}
	return `${d}Z`;
}

/** Each block's outline: its foot on the baseline, its top the silhouette's
 *  (sampled twelve times across), corners rounded. */
export function blockPaths(v: readonly number[]): string[] {
	return slots(v.length).map(([x0, x1]) => {
		const top = Array.from({ length: 13 }, (_, k): [number, number] => {
			const x = x0 + ((x1 - x0) * k) / 12;
			return [x, yOf(heightAt(v, x))];
		});
		return roundPoly([[x0, CHART_H], ...top, [x1, CHART_H]], 3);
	});
}

// ── What the browser is handed ───────────────────────────────────────────

/** One week as the card shows it while it is scrubbed. */
export interface WeekView {
	/** The Figure: its change on the week before ("↓31%"); for the week in
	 *  progress, on the same days of the week before. */
	num: string;
	/** Planned days (Tue–Sat) in it so far, and how many were trained. */
	hit: number;
	planned: number;
	/** The week is still going: its days so far, against the same days. */
	partial: boolean;
	/** "9 Oct – 15 Oct". */
	range: string;
}

/** Everything ./client.ts needs, as JSON in the card. */
export interface ClientData {
	/** The oldest day's date: day i is start + i. */
	start: string;
	weeks: WeekView[];
	/** Per day, oldest first, each layer's opacity in LAYERS order (0 = off). */
	days: number[][];
}

/** The slider's words for a day: "Wed 26 Nov, week of 23 Nov – 29 Nov:
 *  effort down 31% on the week before, 2 of 5 planned days"; in the week in
 *  progress, "Wed 2 Dec, week of 30 Nov – 6 Dec: effort up 38% on the same
 *  days last week, 2 of 2 planned days so far". */
export function dayValueText(data: ClientData, day: number): string {
	const w = data.weeks[Math.floor(day / 7)]!;
	const on = w.partial ? "the same days last week" : "the week before";
	const change =
		w.num === "–"
			? ""
			: w.num === "±0%"
				? `effort level with ${on}, `
				: `effort ${w.num.replace("↑", "up ").replace("↓", "down ")} on ${on}, `;
	return `${longDate(addDays(data.start, day))}, week of ${w.range}: ${change}${w.hit} of ${w.planned} planned days${w.partial ? " so far" : ""}`;
}
