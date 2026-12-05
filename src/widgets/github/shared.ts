// The spiral's geometry, shared by the build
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

/** Drawn: any hex that reaches into the viewBox. */
export const drawn = (x: number, y: number) => x > -R && x < VIEW_W + R && y > -R && y < VIEW_H + R;

/** A pointy-top hexagon's path: its first corner (30°, lower right)
 *  absolute, the rest relative, so every hex of a radius shares one suffix
 *  and the comb's ~500 hexes cost the page a few KB, not ten. */
export function hexPath(x: number, y: number, radius: number): string {
	const a = radius * (S3 / 2);
	const b = radius / 2;
	return `M${(x + a).toFixed(2)},${(y + b).toFixed(2)}${hexTail(a, b, radius)}`;
}
const tails = new Map<number, string>();
const hexTail = (a: number, b: number, r: number) => {
	let t = tails.get(r);
	if (!t) {
		const [A, B, R2] = [a, b, 2 * b].map((v) => v.toFixed(2));
		tails.set(r, (t = `l-${A},${B}l-${A},-${B}v-${R2}l${A},-${B}l${A},${B}z`));
	}
	return t;
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** The YYYY-MM-DD `days` before `today`'s. */
export const daysBefore = (today: string, days: number) =>
	new Date(Date.parse(`${today}T00:00:00Z`) - days * 864e5).toISOString().slice(0, 10);

/** "Dec 2", or "Dec 22, 2025" outside `today`'s year: for accessible names
 *  only (the card shows no dates). */
export function shortDate(iso: string, today: string): string {
	const [y, m, d] = iso.split("-").map(Number);
	return `${MONTHS[m! - 1]} ${d}${String(y) !== today.slice(0, 4) ? `, ${y}` : ""}`;
}

/** A point in units → the axial cell whose full-R hexagon holds it (cube
 *  rounding): the hit test for hovering and tapping any day, the same
 *  geometry that drew it. */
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

/** A project as the client gets it: [owner/name, url, language or "",
 *  swatch class or "", the label's big text]. */
export type ClientRepo = [string, string, string, string, string];

/** What the script needs from the build beyond the markup. */
export interface ClientData {
	/** The newest day (the spiral's centre), YYYY-MM-DD. */
	today: string;
	/** The stars, as shown ("1,234"), and where they link (the owner's
	 *  repositories on GitHub). */
	stars: string;
	starsUrl: string;
	/** The projects it may name. */
	repos: ClientRepo[];
	/** A character a day by spiral index (0 = today), for every day the comb
	 *  draws: 48 for no project (the stars instead), 48 + k for repos[k - 1]. */
	days: string;
	/** The entrance's replay (./client.ts), or none. */
	replay?: Replay;
}

/** What the label shows: a project's name over its language, a PR's
 *  repository with the PR icon, or the stars. */
export interface Headline {
	kind: "repo" | "pr" | "stars";
	/** The big text: a project's or PR's repository ("" for the stars). */
	big: string;
	/** A project's language as named ("" for none: no language line). */
	lang: string;
	/** Its swatch class. */
	sw: string;
	/** Where the label links. */
	url: string;
	/** Its accessible name. */
	name: string;
}

/** THE headline, for the server's markup and the script alike. `when` names
 *  the day ("Today", "Dec 2"); none for the stars at rest. A day with a PR
 *  link names the PR; one with a project names that; anything else (rest,
 *  or a day whose top repository is private or that has no commits) the
 *  stars, which link to the owner's repositories. */
export function headline(
	d: { pr?: { repo: string; url: string; name: string }; repo?: ClientRepo | null; when?: string },
	data: Pick<ClientData, "stars" | "starsUrl">,
): Headline {
	if (d.pr) return { kind: "pr", big: d.pr.repo, lang: "", sw: "", url: d.pr.url, name: d.pr.name };
	const at = d.when ? `${d.when}: ` : "";
	if (d.repo) {
		const [full, url, lang, sw, short] = d.repo;
		return { kind: "repo", big: short, lang, sw, url, name: `${at}${full}${lang ? `, ${lang}` : ""}, on GitHub` };
	}
	return {
		kind: "stars",
		big: "",
		lang: "",
		sw: "",
		url: data.starsUrl,
		name: `${at}${d.when ? "no public project. " : ""}${data.stars} stars on GitHub`,
	};
}

/** The entrance: the comb as of `n` days ago, stepped forward to today. */
export interface Replay {
	/** Days back it starts. */
	n: number;
	/** Each day's fill, by spiral index (0 = today), as one character a day:
	 *  an index into `fills`. Long enough for every drawn slot to look `n`
	 *  days back. */
	seq: string;
	/** Per fill: its colour and the colour of a PR icon on it, per theme. */
	fills: Record<"light" | "dark", Array<[string, string]>>;
	/** Spiral indexes of the days that end as links (their icon rides along). */
	up: number[];
	/** The PR icon's path (16 units) and its size in the comb's units. */
	icon: string;
	iconSize: number;
}
