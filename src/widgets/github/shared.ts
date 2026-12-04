// The spiral's geometry and the label's dates, shared by the build
// (./github.ts, Github.astro) and the browser (./client.ts), so the hex a
// pointer is over is computed by the same numbers that drew it. Kept small:
// everything here ships in the card's chunk.
//
// The comb is drawn once, at build time, in a fixed coordinate space (the
// SVG's viewBox, in "units"): a desktop body (DESIGN_W units wide) plus
// OVERSCAN units past every edge, so the drift (at most 6px) never shows an
// edge. CSS stretches it to the body's width (Github.astro), so a phone's
// card shows the same days in smaller hexes and a tablet's in bigger ones.
// Today sits at the body's centre, or lower where the centre would be under
// the label (a phone's short body): never higher than the label's foot plus
// a clearance (Github.astro, --gh-today-y). So the comb is drawn taller than
// any body, to cover from a low today up past the top edge.

const S3 = Math.sqrt(3);

/** Units across a desktop card's body (its CSS px there). */
export const DESIGN_W = 208;
/** Units down the comb, so that from today it reaches past the top edge
 *  however low today sits: on the smallest card (a 150px phone body, 0.72px
 *  a unit) today's floor of ~84px is 117 units down, and the drawing is
 *  symmetric about today. Taller than any body's own share (a tablet's is
 *  0.86 of its width). */
export const DESIGN_H = 236;
/** Drawn past every edge, in units: ≥ the drift's max + 2px on the smallest
 *  card (12 units are 8.7px on a 150px phone body). */
export const OVERSCAN = 12;
/** The viewBox. */
export const VIEW_W = DESIGN_W + 2 * OVERSCAN;
export const VIEW_H = DESIGN_H + 2 * OVERSCAN;
/** Today's hex's centre: the middle of the viewBox. */
export const CX = VIEW_W / 2;
export const CY = VIEW_H / 2;
/** A hex's circumradius, pointy-top: centre to corner. */
export const R = 7.4;
/** The gap between neighbours: each hex is drawn this much under R. */
export const GUTTER = 1.2;
export const R_DRAWN = R - GUTTER / S3;
/** Horizontal distance between neighbours in a row. */
const COL = S3 * R;
const ROW = 1.5 * R;

// Axial directions, walked round each ring: the spiral's order.
const DIRS = [
	[1, 0],
	[1, -1],
	[0, -1],
	[-1, 0],
	[-1, 1],
	[0, 1],
] as const;

/** The first `n` cells of the spiral as axial [q, r]: today at [0, 0], then
 *  each ring outward, from its lower-left corner round to it again. */
export function spiral(n: number): Array<[number, number]> {
	const out: Array<[number, number]> = [[0, 0]];
	for (let k = 1; out.length < n; k++) {
		let q = -k;
		let r = k;
		for (const [dq, dr] of DIRS)
			for (let j = 0; j < k; j++) {
				out.push([q, r]);
				q += dq;
				r += dr;
			}
	}
	return out.slice(0, n);
}

/** An axial cell's centre, in units. */
export const centre = (q: number, r: number): [number, number] => [CX + COL * (q + r / 2), CY + ROW * r];

/** A pointy-top hexagon's path. */
export function hexPath(x: number, y: number, radius: number): string {
	let d = "";
	for (let k = 0; k < 6; k++) {
		const a = (Math.PI / 3) * k + Math.PI / 6;
		d += (k ? "L" : "M") + (x + radius * Math.cos(a)).toFixed(2) + "," + (y + radius * Math.sin(a)).toFixed(2);
	}
	return d + "Z";
}

/** A point in units → the axial cell whose full-R hexagon holds it (cube
 *  rounding). Full-R regions tile the plane, so every point has one, and
 *  they are the shape of each link's hit area. */
export function cellAt(x: number, y: number): [number, number] {
	const r = (y - CY) / ROW;
	const q = (x - CX) / COL - r / 2;
	const s = -q - r;
	let Q = Math.round(q);
	let Rr = Math.round(r);
	const S = Math.round(s);
	const dq = Math.abs(Q - q);
	const dr = Math.abs(Rr - r);
	const ds = Math.abs(S - s);
	if (dq > dr && dq > ds) Q = -Rr - S;
	else if (dr > ds) Rr = -Q - S;
	return [Q + 0, Rr + 0]; // never -0
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** The YYYY-MM-DD `days` before `today`'s. */
export function daysBefore(today: string, days: number): string {
	return new Date(Date.parse(`${today}T00:00:00Z`) - days * 864e5).toISOString().slice(0, 10);
}

/** "Dec 2", or "Dec 22, 2025" outside `today`'s year. */
export function shortDate(iso: string, today: string): string {
	const [y, m, d] = iso.split("-").map(Number);
	return `${MONTHS[m! - 1]} ${d}${String(y) !== today.slice(0, 4) ? `, ${y}` : ""}`;
}

/** What the script needs to name a hovered day; the rest is in the markup. */
export interface ClientData {
	/** The newest day: the spiral's centre. */
	today: string;
	/** Languages that led a day, by index. */
	langs: string[];
	/** Per spiral index (0 = today): the index into `langs` of the language
	 *  that led the day, -1 for a day with contributions but no commit
	 *  language, -2 for an empty day. */
	days: number[];
	/** Per entry of `langs`: its swatch's class suffix (0–2, or "o"). */
	swatch: string[];
}
