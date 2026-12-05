// The Bay Wheels dial: its geometry, its layers' markup (drawn at build time
// and turned there to the final reading, so the card reads without a script)
// and the turns ./client.ts sets during the entrance. Shared by both, so the
// dial the script turns is the one the build drew.
//
// THE PICTURE. One big circle, centred down the body and right of centre so
// only its LEFT half shows: a band (the lavender track, violet where ridden)
// running off the top and bottom edges, a faint hairline completing the
// circle at the band's inner edge, and two scales:
//   - outside the band, MILES: a tick every 100 mi, long at every 500,
//     numbered 1k, 1.5k, 2k… (turning with the scale);
//   - inside it, SPEED, 0–20 mph only: a tick every half mph, the whole
//     ones long and further in, pointing inward, numbered every 4.
// The violet is PAVED a month at a time: a hairline cut across the band
// where each month's riding began, in the lavender's own shading, so the
// ridden band reads as blocks as long as the months' miles (a ride, at
// this scale, is a pixel or so; a month is a block) and a cut that lands
// on the lavender, ahead of the split as it climbs, is lost in it. A day
// with a ride well past the commute is a deeper sliver, at its miles.
// THE SPLIT is at 9 o'clock: the band turns violet below it, each scale has
// its value at it (the lifetime miles, the month's mph), the tick there is
// "activated" (violet; a short one grows 50%). The odometer pill (HTML,
// ./BikeStats.astro) sits in the circle, MILES under it, and lower, just
// above the speed ring's foot, the month's speed and its unit, "11.0 MPH",
// all three on the circle's centre line. The band is edged along its two
// arcs only, and shaded across its thickness like a cylinder.
//
// THE FIT. The band (the left half) runs off the top and bottom, which
// needs its INNER radius past the body's half-height, and the ghost circle
// at that radius curves back in at the top and bottom right, crossing those
// edges inside the card with room to spare (the prototype's look). A desktop
// body is 83.5 units to its middle, a 500px phone's 84.3, a 360px phone's
// 75.6: the inner radius is 86, just past the tallest of them, which keeps
// the crossing ~23 units in from the right on the shortest (and more on
// the taller). A taller body
// (the two-column grid's at 600–900px, up to 93 units) has the dial scaled
// up by its height instead (BikeStats.astro, --bw-k), so the band still runs
// off and the arc crosses further right, still inside.
//
// Coordinates are UNITS in one fixed space: a desktop card's body is
// DESIGN_W units wide (its CSS px there), and the SVG is stretched to the
// body's width (BikeStats.astro), so the dial keeps its shape on every card.
// Screen angles: 0° east, 90° south. Each scale is drawn with its 0 at the
// split's resting angle (TH, due west) and turned as a whole.

/** Units across a desktop card's body. */
export const DESIGN_W = 208;
/** The SVG's height in units: tall enough to hold the whole circle and the
 *  miles numerals round it, centred on the body (which clips it). */
export const VIEW_H = 300;
/** The dial's inner radius (the band's inner edge, the ghost circle): past a
 *  desktop body's half-height, so the band runs off its top and bottom.
 *  BikeStats.astro scales the dial up for a taller body. */
export const RB = 86;
/** The band's width, and the outer radius. */
const BAND = 24;
export const R = RB + BAND;
/** Room left of the band for the miles ticks and numerals. */
const AX = 34;
export const CX = AX + R;
export const CY = VIEW_H / 2;
/** The speed readout, just above the speed ring's lower ticks and numerals
 *  (where the prototype's MPH tag sat): its centre, units below the dial's.
 *  Its corners stay inside the numerals' inner reach (RING.n less a glyph)
 *  whatever way the ring is turned. */
export const SPEED_DY = 47;

/** The split's resting angle: due west. */
export const TH = 180;
/** Degrees per mile on the miles scale, per mph on the speed scale. */
export const U = 0.08;
export const DS = 8;
/** The miles scale runs from 0 (or, once that is more than a turn, from a
 *  turn's worth back) to this far past the lifetime miles: past the ~±47° of
 *  it the tallest body shows round the split (±590 mi), with room. */
const MILES_PAST = 700;
const MILES_TURN = 4400; // < 360 / U, so no tick lands on another
/** The entrance: the split rises this far, from off the bottom edge (the
 *  band is wholly off-card ~73°–107°) to 9 o'clock, as the odometer runs. */
export const RISE = 82;

const rad = (d: number) => (d * Math.PI) / 180;
/** Two decimals: short attribute strings. */
export const f = (n: number) => n.toFixed(2);
export const P = (r: number, a: number): [number, number] => [CX + r * Math.cos(rad(a)), CY + r * Math.sin(rad(a))];

/** A half-ring's two arcs alone, r0 and r1, from angle a0 to a0 + 180°:
 *  the band's edge, with no line across it at its ends. */
export function halfArcs(r0: number, r1: number, a0: number): string {
	const arc = (r: number) => {
		const [p, q] = [P(r, a0), P(r, a0 + 180)];
		return `M${f(p[0])} ${f(p[1])}A${f(r)} ${f(r)} 0 0 1 ${f(q[0])} ${f(q[1])}`;
	};
	return arc(r1) + arc(r0);
}

/** A ring's sector, r0–r1, clockwise from angle a0 to a1 (at most a half turn). */
function sector(r0: number, r1: number, a0: number, a1: number): string {
	const [p0, p1, q1, q0] = [P(r1, a0), P(r1, a1), P(r0, a1), P(r0, a0)];
	return `M${f(p0[0])} ${f(p0[1])}A${f(r1)} ${f(r1)} 0 0 1 ${f(p1[0])} ${f(p1[1])}L${f(q1[0])} ${f(q1[1])}A${f(r0)} ${f(r0)} 0 0 0 ${f(q0[0])} ${f(q0[1])}Z`;
}

// ── The split and the scales' turns ─────────────────────────────────────
// At rest the split is at TH. In the entrance its angle rises from RISE°
// below TH to TH as the odometer runs from 0 to the lifetime miles, and each
// scale turns, every frame, by whatever puts the current reading at the split.

/** The split's angle at `mi` of `total` miles. */
export const splitAt = (mi: number, total: number) => TH - RISE * (1 - (total > 0 ? mi / total : 1));
/** The miles scale's turn that puts `mi` at the split. */
export const milesTurn = (mi: number, total: number) => splitAt(mi, total) - TH - mi * U;
/** The speed scale's turn that puts `mph` at the split. */
export const speedTurn = (mph: number, mi: number, total: number) => splitAt(mi, total) - TH - mph * DS;

// ── Ticks ───────────────────────────────────────────────────────────────

/** The miles ticks' base, just outside the band. */
const MR = R + 4;
/** The speed scale, hanging inward from one baseline near the band: the
 *  numbered ticks (every 4 mph) long, every other one half as long,
 *  numerals inside them. */
export const RING = { base: RB - 5, short: RB - 11.75, long: RB - 18.5, n: RB - 25 };
/** A speed tick with a numeral. */
const numbered = (v: number) => v % 4 === 0;
/** An activated short tick is this much longer. */
const GROW = 1.5;

/** The tick nearest a reading: every 100 mi, every half mph. */
export const milesTick = (mi: number) => Math.round(mi / 100) * 100;
export const speedTick = (mph: number) => Math.min(20, Math.max(0, Math.round(mph * 2) / 2));

/** A tick's two ends, for a scale (`m` miles, `s` speed), a value, and
 *  whether it is activated. Long ticks keep their length when activated. */
export function tickEnds(kind: "m" | "s", v: number, on: boolean): [number, number, number] {
	if (kind === "m") {
		const major = v % 500 === 0;
		return [MR, MR + (major ? 6 : on ? 3 * GROW : 3), TH + v * U];
	}
	if (numbered(v)) return [RING.base, RING.long, TH + v * DS];
	return [RING.base, on ? RING.base - (RING.base - RING.short) * GROW : RING.short, TH + v * DS];
}

/** Ticks as one path's segments, or (`cls` set) a path of their own. */
const seg = (kind: "m" | "s", v: number, on = false) => {
	const [r0, r1, a] = tickEnds(kind, v, on);
	const [p, q] = [P(r0, a), P(r1, a)];
	return `M${f(p[0])} ${f(p[1])}L${f(q[0])} ${f(q[1])}`;
};
const path = (d: string, cls: string) => `<path d="${d}" class="${cls}"/>`;
/** Every tick of a scale from `from` to `to`, by `step`: one path for the
 *  long ones (`isLong`), one for the short. */
const ticks = (kind: "m" | "s", from: number, to: number, step: number, isLong: (v: number) => boolean) => {
	let long = "";
	let short = "";
	for (let v = from; v <= to; v += step) isLong(v) ? (long += seg(kind, v)) : (short += seg(kind, v));
	return path(long, `${kind}t M`) + path(short, `${kind}t m`);
};

/** A numeral on a scale, upright relative to the split. */
const label = (r: number, a: number, size: number, txt: string, cls: string) => {
	const [x, y] = P(r, a);
	return `<text x="${f(x)}" y="${f(y + size * 0.36)}" font-size="${f(size)}" text-anchor="middle" class="${cls}" transform="rotate(${f(a - TH)} ${f(x)} ${f(y)})">${txt}</text>`;
};

// ── The layers ──────────────────────────────────────────────────────────
// The dial is a stack of same-box SVGs, one per part that moves, so the
// entrance turns each with ONE CSS transform on its <svg> (an HTML box) and
// never rewrites inside one: no SVG layout per frame. Bottom to top:
//   speed  the speed scale and the ghost circle (which no turn changes);
//   track  the pale band and the MILES tag, fixed and upright;
//   lit    the ridden violet: a half-ring whose leading edge is the split,
//          turned with it inside a box clipped to the circle's left half, so
//          what shows is the band from 6 to 9 o'clock;
//   miles  the miles scale;
//   actS, actM  the activated tick on each scale: drawn at the split's
//          resting angle and turned to its value; a long (numbered) and a
//          short-grown one each, an SVG each (data-bw-long on the long one), and the one
//          that applies shows. The switch is the <svg>'s opacity, an HTML
//          box's: on an SVG child it would cost an SVG layout each hop.

export interface Layers {
	speed: string;
	track: string;
	lit: string;
	miles: string;
	/** The long days' slivers, turned with the miles. */
	deep: string;
	actS: { long: string; short: string };
	actM: { long: string; short: string };
}

/** The band's gradients' ids (in the track layer's <defs>, used by both). */
export const CYL = { lit: "wx-bw-cyl-lit", track: "wx-bw-cyl-track" };

/** The miles scale's first and last tick for `total` lifetime miles. */
/** A half-ring, r0–r1, clockwise from angle a0 to a0 + 180°. */
export const halfRing = (r0: number, r1: number, a0: number) => sector(r0, r1, a0, a0 + 180);

export function milesRange(total: number): [number, number] {
	const top = milesTick(total) + MILES_PAST;
	return [Math.max(0, top - MILES_TURN), top];
}

/** A long day's sliver is at least this wide (degrees): a day's miles are
 *  under a degree, a hairline at this scale. */
const LONG_MIN = 1.4;

/** `total` lifetime miles; `cuts`, where each month's riding began; `long`,
 *  the long days' [from, to] miles. */
export function layers(total: number, cuts: readonly number[] = [], long: readonly [number, number][] = []): Layers {
	const [from, top] = milesRange(total);
	let speed = `<circle class="ghost" cx="${f(CX)}" cy="${f(CY)}" r="${f(RB)}" fill="none"/>`;
	speed += ticks("s", 0, 20, 0.5, numbered);
	for (let v = 0; v <= 20; v += 4) speed += label(RING.n, TH + v * DS, 6.6, String(v), "sn");
	let miles = ticks("m", from, top, 100, (v) => v % 500 === 0);
	for (let v = Math.ceil(from / 500) * 500; v <= top; v += 500)
		miles += label(R + 21, TH + v * U, 7, v === 0 ? "0" : `${v / 1000}k`, "mn");
	// The paving: across the band, stroked with the lavender's own gradient
	// (centred on the dial, so it matches however the scale turns).
	let cut = "";
	for (const v of cuts) {
		if (v <= from || v >= total) continue;
		const [p, q] = [P(RB, TH + v * U), P(R, TH + v * U)];
		cut += `M${f(p[0])} ${f(p[1])}L${f(q[0])} ${f(q[1])}`;
	}
	if (cut) miles = `<path d="${cut}" class="cut" stroke="url(#${CYL.track})"/>` + miles;
	// The long days, on the scale: centred on the day, widened to LONG_MIN,
	// but never past the total (the split, at rest), into the lavender.
	let deep = "";
	for (const [a, b] of long) {
		if (a <= from || b > total) continue;
		const [mid, half] = [TH + ((a + b) / 2) * U, Math.max((b - a) * U, LONG_MIN) / 2];
		deep += sector(RB, R, mid - half, Math.min(mid + half, TH + total * U));
	}
	const unit = (x: number, y: number, txt: string) =>
		`<text class="unit" font-size="5" text-anchor="middle" x="${f(x)}" y="${f(y)}">${txt}</text>`;
	// Value 0's ticks, at the split: 0 is a long tick on both scales; the short
	// ones are drawn at the next value back round to the split.
	const act = (kind: "m" | "s", next: number) => ({
		long: path(seg(kind, 0, true), `${kind}t act`),
		short: path(seg(kind, next, true), `${kind}t act`),
	});
	// The band's shading: a radial gradient ACROSS its thickness for each of
	// its two colours, lighter at the inner edge, the colour itself most of
	// the way, deeper at the outer edge, so it reads as a gentle cylinder.
	// Centred on the dial, so the violet's turning does not move it. The stop
	// colours are CSS (BikeStats.astro), from the theme's tokens.
	const cyl = (id: string) =>
		`<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${f(CX)}" cy="${f(CY)}" r="${f(R)}">` +
		`<stop offset="${(RB / R).toFixed(4)}" class="cyl-in"/><stop offset="0.89" class="cyl-mid"/><stop offset="1" class="cyl-out"/>` +
		`</radialGradient>`;
	return {
		speed,
		track:
			`<defs>${cyl(CYL.lit)}${cyl(CYL.track)}</defs>` +
			`<path class="track" d="${halfRing(RB, R, 90)}"/>` +
			`<path class="track-edge" d="${halfArcs(RB, R, 90)}"/>` +
			unit(CX, CY + 21, "MILES"),
		// The violet and its edge, the arcs only: no line where it meets the
		// lavender at the split.
		lit: `<path class="lit" d="${halfRing(RB, R, TH - 180)}"/><path class="lit-edge" d="${halfArcs(RB, R, TH - 180)}"/>`,
		miles,
		deep: deep && path(deep, "deep"),
		actS: act("s", 0.5),
		actM: act("m", 100),
	};
}

/** Each layer's turn (degrees) at a reading `mi`, `mph` of `total` miles,
 *  and which activated tick (long or short) applies on each scale. */
export function turns(mi: number, mph: number, total: number) {
	const vm = milesTick(mi);
	const vs = speedTick(mph);
	const mLong = vm % 500 === 0;
	const sLong = numbered(vs);
	const m = milesTurn(mi, total);
	const s = speedTurn(mph, mi, total);
	return {
		speed: s,
		miles: m,
		split: splitAt(mi, total) - TH,
		// the activated tick, from where it is drawn (0, or one step on) to its value
		actM: m + (vm - (mLong ? 0 : 100)) * U,
		actS: s + (vs - (sLong ? 0 : 0.5)) * DS,
		mLong,
		sLong,
	};
}

// ── The odometers ───────────────────────────────────────────────────────
// The miles: five whole-mile wheels and a tenths wheel; the speed: two
// whole-mph wheels and a tenths wheel. Each wheel is a column of 0–9 and a
// second 0, moved up a digit's height per step: the tenths wheel rolls
// continuously and the ones above it carry as it passes 9, like a real
// odometer. Leading zeros are ghosted.

export const WHEELS = 6;
export const SPEED_WHEELS = 3;
/** A wheel's digit pitch, in em. */
export const PITCH = 1.2;

/** Each of `n` wheels' position (in digits, top wheel first) at `value`, to
 *  a tenth. At rest (`settled`), the tenths wheel sits on a digit. */
export function wheelPos(value: number, settled = false, n = WHEELS): number[] {
	let v = Math.max(0, value * 10);
	if (settled) v = Math.round(v);
	const pos: number[] = [v % 10];
	for (let i = 1; i < n; i++) {
		const below = pos[i - 1]!;
		pos[i] = (Math.floor(v / 10 ** i) % 10) + (below > 9 ? below - 9 : 0);
	}
	return pos.reverse();
}
/** How many of `n` wheels' whole-number wheels (all but the tenths) are
 *  leading zeros. */
export const leadingZeros = (value: number, n = WHEELS) => n - 1 - String(Math.max(1, Math.floor(value))).length;

// ── The entrance's clock ────────────────────────────────────────────────

/** The odometer's run to the start of its recent days, in seconds; they
 *  follow, DAY_S each, and the speed's spring settles after. */
export const REVEAL_S = 3.4;
/** One recent day: the wheels roll its miles over ROLL of it, then rest. */
export const DAY_S = 0.18;
const ROLL = 0.65;
/** The whole run, with these recent days (none, when none was ridden:
 *  milesAt has no tail to play then). */
export const revealEnd = (recent: readonly number[]) => REVEAL_S + (recent.some((m) => m > 0) ? recent.length * DAY_S : 0);
/** The share of it the stretch before the record (one flat average) takes. */
const PRE_T = 0.15;
const easeOut = (t: number) => 1 - (1 - t) ** 3;

/** Miles on the odometer `t` seconds into the entrance: the pre-record
 *  stretch races by, then the months, eased out to settle where the
 *  `recent` days begin; then those a day at a time, each day's miles
 *  rolling on and resting (a day off just rests). */
export function milesAt(t: number, total: number, pre: number, recent: readonly number[] = []): number {
	const tail = recent.reduce((a, b) => a + b, 0);
	if (t > REVEAL_S && tail > 0) {
		const k = (t - REVEAL_S) / DAY_S;
		const i = Math.floor(k);
		if (i >= recent.length) return total;
		let mi = total - tail;
		for (let j = 0; j < i; j++) mi += recent[j]!;
		const s = Math.min(1, (k - i) / ROLL);
		return mi + recent[i]! * s * s * (3 - 2 * s);
	}
	total -= tail;
	const u = Math.min(1, t / REVEAL_S);
	if (!(pre > 0 && pre < total)) return total * easeOut(u);
	if (u < PRE_T) {
		const s = u / PRE_T;
		return pre * s * (0.6 + 0.4 * s);
	}
	return pre + (total - pre) * easeOut((u - PRE_T) / (1 - PRE_T));
}

/** The speed's spring: critically damped, rad/s. */
const OMEGA = 11;
/** The speed `x` and its rate `v` after `dt` seconds pulled toward `target`,
 *  integrated in steps of at most 1/60s (one step of a slow frame would
 *  overshoot and diverge: semi-implicit Euler needs OMEGA·step < 2). */
export function spring(x: number, v: number, target: number, dt: number): [number, number] {
	const n = Math.ceil(dt * 60);
	for (let k = 0; k < n; k++) {
		v += (OMEGA * OMEGA * (target - x) - 2 * OMEGA * v) * (dt / n);
		x += v * (dt / n);
	}
	return [x, v];
}
