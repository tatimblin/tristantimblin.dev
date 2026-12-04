// The GitHub card's colours: any linguist language colour → a four-step
// activity ramp, and which languages a card names. Build time only (the
// frontmatter of Github.astro, via ./github.ts): nothing here reaches the
// browser but the hex values it returns, written into the page's CSS.
//
// Pure functions, no dependencies. The colour maths is OKLab/OKLCH (Björn
// Ottosson's), the contrast WCAG 2.x. The rules and the reasoning behind each
// threshold were worked out against every linguist colour in the design
// exploration (8-language-system, 10-combined); the three rules are:
//
//   1. RAMP. Lightness IS activity, so every language takes the SAME four
//      lightness stops per theme and contributes only its hue and chroma.
//   2. COLLISIONS. Two named languages whose ramps would read alike have the
//      lower-ranked one's hue rotated (never its lightness) until they part.
//   3. CAP. At most three languages are named; the rest are "other", a
//      near-neutral ramp that still shows activity. A day with contributions
//      but no commit language (reviews, PRs, private repositories GitHub will
//      not name) is the flat "pr" grey, an empty day the faintest grey.

// ── Colour maths ─────────────────────────────────────────────────────────

export type Rgb = [number, number, number];
export type Hex = string;

const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const gam = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

export function hexToRgb(hex: Hex): Rgb {
	const h = hex.length === 4 ? [...hex.slice(1)].map((x) => x + x) : (hex.slice(1).match(/\w\w/g) ?? []);
	const [r = 0, g = 0, b = 0] = h.map((x) => parseInt(x, 16) / 255);
	return [r, g, b];
}

export const rgbToHex = (rgb: Rgb): Hex =>
	"#" +
	rgb
		.map((v) =>
			Math.round(Math.min(1, Math.max(0, v)) * 255)
				.toString(16)
				.padStart(2, "0"),
		)
		.join("");

export function rgbToOklab(rgb: Rgb): Rgb {
	const [r, g, b] = rgb.map(lin) as Rgb;
	const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
	const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
	const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
	return [
		0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
		1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
		0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
	];
}

function oklabToLinear([L, a, b]: Rgb): Rgb {
	const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
	const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
	const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
	return [
		4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
		-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
		-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
	];
}

/** [L, C, h°] of a hex colour. */
export function oklch(hex: Hex): Rgb {
	const [L, a, b] = rgbToOklab(hexToRgb(hex));
	return [L, Math.hypot(a, b), ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360];
}

const lchToLab = (L: number, C: number, h: number): Rgb => [
	L,
	C * Math.cos((h * Math.PI) / 180),
	C * Math.sin((h * Math.PI) / 180),
];
const inGamut = (lab: Rgb) => oklabToLinear(lab).every((v) => v >= -1e-4 && v <= 1 + 1e-4);

/** OKLCH → hex. Out of gamut, it keeps L and h and gives up chroma (a binary
 *  search), so lightness, the activity channel, is never bent. */
export function lchToHex(L: number, C: number, h: number): Hex {
	let lo = 0;
	let hi = C;
	if (inGamut(lchToLab(L, C, h))) lo = C;
	else
		for (let i = 0; i < 24; i++) {
			const mid = (lo + hi) / 2;
			if (inGamut(lchToLab(L, mid, h))) lo = mid;
			else hi = mid;
		}
	return rgbToHex(oklabToLinear(lchToLab(L, lo, h)).map(gam) as Rgb);
}

const luminance = (hex: Hex) => {
	const [r, g, b] = hexToRgb(hex).map(lin) as Rgb;
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** WCAG 2.x contrast ratio. */
export function contrast(x: Hex, y: Hex): number {
	const a = luminance(x);
	const b = luminance(y);
	return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
/** Distance in OKLab (ΔE ok): ~0.02 is a just-noticeable difference. */
export function deltaE(x: Hex, y: Hex): number {
	const p = rgbToOklab(hexToRgb(x));
	const q = rgbToOklab(hexToRgb(y));
	return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

// ── The themes ───────────────────────────────────────────────────────────

export type Theme = "light" | "dark";
export const THEMES: readonly Theme[] = ["light", "dark"];

/** What the ramps are measured against. `card` is the theme's
 *  --card-background and `ink` its --text-primary (themes/{light,dark}.css:
 *  keep them in step). `empty` and `pr` are this card's own two warm greys,
 *  the faintest for an empty day and a step up for contributions with no
 *  commit language. */
export const THEME: Record<Theme, { card: Hex; ink: Hex; empty: Hex; pr: Hex }> = {
	light: { card: "#fdfdfd", ink: "#000000", empty: "#f1f0ec", pr: "#e2dfd8" },
	dark: { card: "#1c1b18", ink: "#f3eee4", empty: "#262521", pr: "#3a3833" },
};

// ── Rule 1: the ramp ─────────────────────────────────────────────────────
// Every language uses the same four OKLCH lightness stops per theme (pale →
// deep on paper, dim → bright in the dark):
//  - chroma is the base's, clamped to [0.095, 0.15] and shaped per step, and
//    never under 0.045, so a language day is never taken for the warm greys
//    (chroma ~0.007);
//  - an achromatic base (C's #555, Crystal's #000100: chroma < 0.035) has no
//    hue to keep, so it takes a steel hue (230°) at low chroma, which the
//    collision rule may still move;
//  - a yellow (h 75–125°) bends toward amber, at least 8° and up to 18° as it
//    deepens, so JavaScript's busy days read as gold, not olive, and its pale
//    ones stay apart from the greens;
//  - guards: step 1 clears MIN_C1 contrast with the card and MIN_DE_PR from
//    the PR grey; step 4 clears 3:1 with the card; adjacent steps differ by
//    MIN_DE_STEP. A miss nudges that step's lightness away from the card.

export const STOPS: Record<Theme, readonly number[]> = {
	light: [0.865, 0.745, 0.615, 0.475],
	dark: [0.43, 0.555, 0.69, 0.835],
};
/** Chroma per step, as a share of the language's. Step 1 on paper is 0.68,
 *  not lower: paler, the yellows and greens ran together (JavaScript and
 *  Shell were ΔE 0.043). */
const CSHAPE: Record<Theme, readonly number[]> = {
	light: [0.68, 0.84, 1, 0.88],
	dark: [0.62, 0.86, 1, 0.72],
};
export const MIN_C1: Record<Theme, number> = { light: 1.3, dark: 1.8 };
export const MIN_C4 = 3;
export const MIN_DE_PR = 0.045;
export const MIN_DE_STEP = 0.09;

/** The hue a language's ramp starts from. */
export function baseHue(hex: Hex): number {
	const [, C, h] = oklch(hex);
	return C < 0.035 ? 230 : h;
}

/** A language's four steps, quiet to busy, for a theme (at `hue`, which the
 *  collision rule may have rotated). */
export function ramp(hex: Hex, theme: Theme, hue = baseHue(hex)): Hex[] {
	const t = THEME[theme];
	const [, C0] = oklch(hex);
	const c = C0 < 0.035 ? 0.065 : Math.min(0.15, Math.max(0.095, C0));
	const L = STOPS[theme].slice();
	const at = (i: number) => {
		const deep = theme === "light" ? i / 3 : 1 - i / 3; // 0 = palest on this theme, 1 = deepest
		const h =
			hue > 75 && hue < 125 ? hue - Math.max(8, 18 * deep) * Math.sin(((hue - 75) / 50) * Math.PI) : hue;
		return lchToHex(L[i]!, Math.max(0.045, c * CSHAPE[theme][i]!), h);
	};
	const out = [0, 1, 2, 3].map(at);
	const away = theme === "light" ? -0.01 : 0.01; // the direction that raises contrast with the card
	for (let n = 0; n < 20 && (contrast(out[0]!, t.card) < MIN_C1[theme] || deltaE(out[0]!, t.pr) < MIN_DE_PR); n++) {
		L[0]! += away;
		out[0] = at(0);
	}
	for (let n = 0; n < 20 && contrast(out[3]!, t.card) < MIN_C4; n++) {
		L[3]! += away;
		out[3] = at(3);
	}
	for (let i = 1; i < 4; i++)
		for (let n = 0; n < 10 && deltaE(out[i]!, out[i - 1]!) < MIN_DE_STEP; n++) {
			L[i]! += away;
			out[i] = at(i);
		}
	return out;
}

/** "other" (languages past the cap): a near-neutral grey that leans cool (h
 *  250, C 0.008) where the PR and empty greys are warm, on a COMPRESSED band,
 *  so it still ramps with activity ("commits, in a language not named") but
 *  its busiest day stops well short of a named language's. Step 1 is kept
 *  MIN_DE_PR from the flat PR grey. */
const OTHER_STOPS: Record<Theme, readonly number[]> = {
	light: [0.845, 0.775, 0.7, 0.625],
	dark: [0.405, 0.475, 0.555, 0.635],
};
export function otherRamp(theme: Theme): Hex[] {
	const L = OTHER_STOPS[theme].slice();
	const at = (l: number) => lchToHex(l, 0.008, 250);
	const out = L.map(at);
	for (let n = 0; n < 20 && deltaE(out[0]!, THEME[theme].pr) < MIN_DE_PR; n++) {
		L[0]! += theme === "light" ? -0.01 : 0.01;
		out[0] = at(L[0]!);
	}
	return out;
}

// ── Rule 2: collisions ───────────────────────────────────────────────────
// Ramps are compared at their mid step (index 2). The top language always
// keeps its linguist hue; each other named language may rotate by 0, ±12°,
// ±24° … ±96°. The set of rotations with the least total rotation in which
// every pair of mids is ≥ MIN_DE_MID apart and every mid ≥ MIN_DE_OTHER from
// the "other" grey wins; on equal totals the lower-ranked language is the one
// that moves. If none clears, the set with the widest smallest gap wins.
// Lightness never separates languages (it means activity). Exhaustive: 17^(N-1)
// sets, 289 at the cap of 3.

export const MIN_DE_MID = 0.085;
export const MIN_DE_OTHER = 0.05;
const OFFSETS = [0, ...Array.from({ length: 16 }, (_, k) => (k % 2 ? -1 : 1) * 12 * (1 + (k >> 1)))];

export interface LanguageRamp {
	name: string;
	color: Hex;
	ramp: Hex[];
	/** Degrees the hue was rotated by (0 for most). */
	nudge: number;
	/** ΔE of its mid step from the nearest other named language's. */
	de: number;
}

export function resolveRamps(
	langs: readonly { name: string; color: Hex }[],
	theme: Theme,
	withOther = true,
): LanguageRamp[] {
	if (!langs.length) return [];
	const oth = withOther ? otherRamp(theme)[2]! : null;
	type Pick = { off: number; r: Hex[] };
	const cand: Pick[][] = langs.map(({ color }, i) =>
		(i ? OFFSETS : [0]).map((off) => ({ off, r: ramp(color, theme, (baseHue(color) + off + 360) % 360) })),
	);
	let best: { ok: boolean; cost: number; gap: number; pick: Pick[] } | null = null;
	const walk = (i: number, pick: Pick[]) => {
		if (i === langs.length) {
			let gap = Infinity;
			for (let a = 0; a < pick.length; a++) {
				if (oth) gap = Math.min(gap, deltaE(oth, pick[a]!.r[2]!) / MIN_DE_OTHER);
				for (let b = 0; b < a; b++) gap = Math.min(gap, deltaE(pick[a]!.r[2]!, pick[b]!.r[2]!) / MIN_DE_MID);
			}
			const ok = gap >= 1;
			const cost = pick.reduce((s, p, k) => s + Math.abs(p.off) * (1 + 0.001 * (langs.length - k)), 0);
			if (
				!best ||
				(ok && !best.ok) ||
				(ok && best.ok && cost < best.cost) ||
				(!ok && !best.ok && gap > best.gap)
			)
				best = { ok, cost, gap, pick: pick.slice() };
			return;
		}
		for (const c of cand[i]!) {
			pick.push(c);
			walk(i + 1, pick);
			pick.pop();
		}
	};
	walk(0, []);
	const chosen = best!.pick;
	return langs.map(({ name, color }, i) => {
		const r = chosen[i]!.r;
		const others = chosen.filter((_, j) => j !== i).map((p) => deltaE(p.r[2]!, r[2]!));
		return { name, color, ramp: r, nudge: chosen[i]!.off, de: Math.min(Infinity, ...others) };
	});
}

// ── Rule 3: the cap, and each day's language ─────────────────────────────
// A day's language is the one with the most commits that day (a tie goes to
// the language with more commits over the days classified). The NAMED
// languages are the top CAP by the number of days they lead (tie: commits),
// each leading at least MIN_SHARE of the language days, except the first (a
// 2% tail is noise, and goes to "other"). Days led by anything else are
// "other"; days with contributions but no commit language are "pr"; days
// with none are "empty".

export const CAP = 3;
export const MIN_SHARE = 0.05;

export type DayLangs = Readonly<Record<string, number>>;
export interface ClassDay {
	count: number;
	langs?: DayLangs;
}
export type DayClass = "empty" | "pr" | "other" | (string & {});

export interface Classified {
	/** The named languages, in order: the first is the card's main language. */
	shown: string[];
	/** Every language by commits over the days classified. */
	rank: string[];
	/** The language that led a day, or null. */
	dominant(langs: DayLangs | undefined): string | null;
	/** A day's class: a named language, "other", "pr" or "empty" (also for
	 *  days that were not classified, against the same ranking). */
	classOf(day: ClassDay): DayClass;
}

export function classify(days: readonly ClassDay[], cap = CAP): Classified {
	const tot: Record<string, number> = {};
	for (const d of days) for (const [k, v] of Object.entries(d.langs ?? {})) tot[k] = (tot[k] ?? 0) + v;
	const rank = Object.keys(tot).sort((a, b) => tot[b]! - tot[a]! || a.localeCompare(b));
	const pos = (k: string) => {
		const i = rank.indexOf(k);
		return i < 0 ? rank.length : i;
	};
	const dominant = (langs: DayLangs | undefined) => {
		const e = Object.entries(langs ?? {}).filter(([, v]) => v > 0);
		if (!e.length) return null;
		e.sort((a, b) => b[1] - a[1] || pos(a[0]) - pos(b[0]) || a[0].localeCompare(b[0]));
		return e[0]![0];
	};
	const led: Record<string, number> = {};
	let langDays = 0;
	for (const d of days) {
		const k = dominant(d.langs);
		if (!k) continue;
		led[k] = (led[k] ?? 0) + 1;
		langDays++;
	}
	const shown = Object.keys(led)
		.sort((a, b) => led[b]! - led[a]! || pos(a) - pos(b))
		.slice(0, cap)
		.filter((k, i) => i === 0 || led[k]! >= MIN_SHARE * langDays);
	const classOf = (d: ClassDay): DayClass => {
		if (!d.count) return "empty";
		const k = dominant(d.langs);
		return !k ? "pr" : shown.includes(k) ? k : "other";
	};
	return { shown, rank, dominant, classOf };
}

// ── Activity ─────────────────────────────────────────────────────────────

/** A day's contributions → its ramp step, 1–4 (0 for none). Fixed counts, not
 *  quartiles, so a step means the same work whatever the year looked like. */
export const activityStep = (n: number): 0 | 1 | 2 | 3 | 4 =>
	n <= 0 ? 0 : n <= 2 ? 1 : n <= 7 ? 2 : n <= 16 ? 3 : 4;
