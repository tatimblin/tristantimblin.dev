// A theme: the /chat page's whole look, as one small palette. A name, three
// colours (the paper, the ink on it, one accent) and the prompt line's
// style; code works out everything else. set_theme makes one (a preset, or
// a palette the model invents for "a matcha-themed website"), the theme
// card edits one, and the session keeps one (./session.ts View).
//
// The page draws a theme through the design system's mapping rule
// (theme/design-system/src/tokens/presets.css): five --whisper-* colours
// and the painting's blend values become every page and card token.
// `themeVars` is that set, worked out here so the Worker, the page and the
// card all agree on it: the soft and line colours mixed from the ink and
// the paper (in OKLab, as CSS color-mix would), and the art's blend from
// whether the paper is dark.
//
// `fixContrast` keeps a palette readable without ever refusing one: an ink
// under 4.5:1 on its paper becomes a near-black or near-white, an accent
// under 3:1 becomes the ink. Pure WCAG 2 math, no DOM: it runs in the
// Worker, and on the page while the card is edited.
//
// Colours are strict lowercase `#rrggbb` and names a short closed charset,
// so nothing from the model reaches CSS or HTML but a checked hex.

import * as z from "zod/mini";

/** A colour: `#rrggbb`, lowercase. */
export const HEX = /^#[0-9a-f]{6}$/;
export const Hex = z.string().check(z.regex(HEX));
export type Hex = z.infer<typeof Hex>;

/** A theme's name: 1 to 24 lowercase letters, digits, spaces or hyphens,
 *  starting and ending with a letter or digit ("matcha latte"). */
export const NAME = /^[a-z0-9](?:[a-z0-9 -]{0,22}[a-z0-9])?$/;
export const ThemeName = z.string().check(z.regex(NAME));

/** The prompt line's look, as Powerlevel10k draws them: lean (plain text,
 *  the status over the ❯ line) or rainbow (coloured segments, one line). */
export const PROMPT_STYLES = ["lean", "rainbow"] as const;
export const PromptStyle = z.enum(PROMPT_STYLES);
export type PromptStyle = z.infer<typeof PromptStyle>;

export const Theme = z.strictObject({ name: ThemeName, paper: Hex, ink: Hex, accent: Hex, prompt: PromptStyle });
export type Theme = z.infer<typeof Theme>;

/** The colours of a theme, which is all the contrast rules look at. */
export type Palette = Pick<Theme, "paper" | "ink" | "accent">;

/** The four named looks, from the design system's old preset blocks:
 *  paper is the default, and what "clear" and "reset" go back to. */
export const PRESET_NAMES = ["paper", "night", "sky", "matcha"] as const;
export type PresetName = (typeof PRESET_NAMES)[number];
export const PRESETS: Record<PresetName, Theme> = {
	paper: { name: "paper", paper: "#f5f1e8", ink: "#2c2722", accent: "#c9762a", prompt: "lean" },
	night: { name: "night", paper: "#10131a", ink: "#e3e6ee", accent: "#e0a95a", prompt: "lean" },
	sky: { name: "sky", paper: "#eaf1f6", ink: "#1f2e3b", accent: "#d46a4e", prompt: "lean" },
	matcha: { name: "matcha", paper: "#eef0e2", ink: "#2a3122", accent: "#6f8f3a", prompt: "lean" },
};
export const DEFAULT_THEME: Theme = PRESETS.paper;

/** Two themes are the same look when every field is. */
export const sameTheme = (a: Theme, b: Theme) => a.name === b.name && a.paper === b.paper && a.ink === b.ink && a.accent === b.accent && a.prompt === b.prompt;

// ---- colour math -----------------------------------------------------------

type Rgb = [number, number, number];

const channels = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as Rgb;
const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const fromLinear = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
const hexOf = (rgb: Rgb) => `#${rgb.map((c) => Math.round(Math.min(1, Math.max(0, c)) * 255).toString(16).padStart(2, "0")).join("")}`;

/** WCAG 2's relative luminance, 0 (black) to 1 (white). */
export function luminance(hex: string): number {
	const [r, g, b] = channels(hex).map(toLinear) as Rgb;
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2's contrast ratio between two colours, 1 to 21. */
export function contrast(a: string, b: string): number {
	const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
	return (hi + 0.05) / (lo + 0.05);
}

/** What a ratio passes, as a design system's token sheet labels it: AAA
 *  (7:1, any text), AA (4.5:1), AA·lg (3:1, large text and marks), or
 *  "low". */
export const contrastGrade = (r: number) => (r >= 7 ? "AAA" : r >= 4.5 ? "AA" : r >= 3 ? "AA·lg" : "low");

// sRGB <-> OKLab (Björn Ottosson's matrices), for mixing as CSS does.
function toOklab(hex: string): Rgb {
	const [r, g, b] = channels(hex).map(toLinear) as Rgb;
	const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
	const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
	const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
	return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function fromOklab([L, a, b]: Rgb): string {
	const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
	const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
	const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
	const rgb: Rgb = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
	return hexOf(rgb.map(fromLinear) as Rgb);
}

/** `color-mix(in oklab, a p%, b)` as a hex: `p` of `a`, the rest `b`. */
export function mix(a: string, p: number, b: string): string {
	const x = toOklab(a);
	const y = toOklab(b);
	return fromOklab(x.map((v, i) => v * p + y[i]! * (1 - p)) as Rgb);
}

// ---- what a theme draws ----------------------------------------------------

/** A paper is dark when light text reads better on it than dark text does
 *  (luminance under ~0.18): the page then takes the dark blends. */
export const isDark = (paper: string) => contrast(paper, "#ffffff") > contrast(paper, "#000000");

/** The two colours a theme derives: soft (secondary text) and line (the
 *  hairlines), each the ink mixed into the paper. */
export const derived = (t: Palette) => ({ soft: mix(t.ink, 0.55, t.paper), line: mix(t.ink, 0.15, t.paper) });

/** Everything the page sets for a theme, as CSS custom properties (and
 *  color-scheme) on <html>: the five --whisper-* colours and the
 *  painting's blend, dark or light by the paper. Every value is a hex or
 *  one of a few fixed words (the pre-paint script checks them again). */
export function themeVars(t: Palette): Record<string, string> {
	const { soft, line } = derived(t);
	const dark = isDark(t.paper);
	return {
		"color-scheme": dark ? "dark" : "light",
		"--whisper-paper": t.paper,
		"--whisper-ink": t.ink,
		"--whisper-soft": soft,
		"--whisper-accent": t.accent,
		"--whisper-line": line,
		"--whisper-blend": dark ? "screen" : "multiply",
		"--whisper-art-blend": dark ? "normal" : "multiply",
		"--whisper-art-show": dark ? "0.35" : "0",
		"--whisper-art-dim": dark ? "0.92" : "1",
	};
}

/** What each of themeVars' values may be, as pattern sources (strings,
 *  so the inline pre-paint script, src/components/chat/ChatPreset.astro,
 *  can carry them): a hex for a colour, one of a few words for the rest.
 *  A stored set with anything else is thrown away for the default. */
export const VAR_PATTERNS: Record<string, string> = {
	"color-scheme": "^(?:light|dark)$",
	"--whisper-paper": HEX.source,
	"--whisper-ink": HEX.source,
	"--whisper-soft": HEX.source,
	"--whisper-accent": HEX.source,
	"--whisper-line": HEX.source,
	"--whisper-blend": "^(?:screen|multiply)$",
	"--whisper-art-blend": "^(?:normal|multiply)$",
	"--whisper-art-show": "^(?:0|0\\.35)$",
	"--whisper-art-dim": "^(?:1|0\\.92)$",
};

/** The inks a too-faint one is swapped for: whichever reads better. */
export const SAFE_INKS = ["#141414", "#f2f2f2"] as const;
/** And when neither reaches 4.5:1 (a mid-grey paper): black or white. */
export const PURE_INKS = ["#000000", "#ffffff"] as const;

/** The minimum ratios: the ink as body text, the accent as a mark. */
export const MIN_INK = 4.5;
export const MIN_ACCENT = 3;

/** `t` made readable, never refused: an ink under 4.5:1 on the paper
 *  becomes the better of near-black and near-white (black or white when
 *  even that falls short), then an accent under
 *  3:1 becomes the ink. Answers the theme and its final ratios (the card
 *  shows them). A palette that already passes comes back as it was. */
export function fixContrast<T extends Palette>(t: T): { theme: T; contrast: { ink: number; accent: number } } {
	let ink = t.ink;
	const better = (cs: readonly string[]) => cs.reduce((best, c) => (contrast(c, t.paper) > contrast(best, t.paper) ? c : best));
	if (contrast(ink, t.paper) < MIN_INK) {
		ink = better(SAFE_INKS);
		// A mid-grey paper: neither near colour reaches 4.5:1, so the pure one.
		if (contrast(ink, t.paper) < MIN_INK) ink = better(PURE_INKS);
	}
	const accent = contrast(t.accent, t.paper) < MIN_ACCENT ? ink : t.accent;
	const theme = { ...t, ink, accent };
	return { theme, contrast: { ink: contrast(ink, t.paper), accent: contrast(accent, t.paper) } };
}
