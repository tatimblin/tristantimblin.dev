// The pieces every widget kind's ANSI renderer is built from: measuring,
// truncating, colour, links, and the dashed box that echoes the design
// system's dashed edges. No terminal library: lines are plain strings, so
// the SSH server, the xterm preview and the tests all share them.
//
// THE CONTRACT (every `ansi()`)
// - Pure and deterministic: the same data and context give the same lines.
// - No line is wider than `ctx.width` cells, measured with string-width
//   (escape codes and OSC 8 links count as nothing). A line that doesn't fit
//   is cut with an ellipsis, never wrapped; a resized terminal re-renders.
// - Colour only when `ctx.color` isn't "none": secondary text is dim, the
//   headline bold, a link in the link colour where the palette has one.
// - Links are OSC 8 when `ctx.osc8`, otherwise their words as plain text.
// - Every piece of data goes through `cleanLine` (core/sanitize.ts) before
//   it's drawn, so the only escapes in a line are the ones added here.

import stringWidth from "string-width";
import { cleanLine } from "../core/sanitize";
import type { AnsiContext } from "./define";

/** The widest a box gets, however wide the terminal: about the page's 60ch. */
export const MAX_BOX = 64;
/** Below this, a box has no room for its border: its rows print bare. */
const MIN_BOX = 8;

/** Cells a string takes on screen; escape codes and links count as nothing. */
export const cells = (s: string) => stringWidth(s);

/** A string's escape codes (SGR and OSC 8) removed: what a reader sees. */
export const plain = (s: string) => s.replace(/\x1b\]8;;[^\x07\x1b]*(?:\x07|\x1b\\)/g, "").replace(/\x1b\[[0-9;]*m/g, "");

const graphemes = new Intl.Segmenter("en", { granularity: "grapheme" });

/** `s` cut to `max` cells with an ellipsis ("…", or "..." without unicode).
 *  Cuts between graphemes, so a wide glyph or an emoji is never split. Data
 *  is cleaned as one line first (core/sanitize.ts: events arrive clean, and
 *  this is the renderer's own guard), so it can't break a line or restyle
 *  the terminal: the only escapes in a line are the renderer's. */
export function truncate(s: string, max: number, unicode: boolean): string {
	s = cleanLine(s);
	if (max <= 0) return "";
	if (cells(s) <= max) return s;
	const ell = unicode ? "…" : "...";
	if (max <= ell.length) return ell.slice(0, max);
	let out = "";
	let w = 0;
	for (const { segment } of graphemes.segment(s)) {
		const g = cells(segment);
		if (w + g > max - ell.length) break;
		out += segment;
		w += g;
	}
	return out.trimEnd() + ell;
}

/** `s` padded with spaces to `w` cells, on the right (or the left). */
export const pad = (s: string, w: number, left = false) => {
	const fill = " ".repeat(Math.max(0, w - cells(s)));
	return left ? fill + s : s + fill;
};

/** How a run of text is drawn. */
export type Tone = "plain" | "dim" | "bold" | "link";

const LINK: Record<AnsiContext["color"], string> = {
	none: "",
	"16": "34",
	// The design system's link blue (#2952cc), as near as each palette gets.
	"256": "38;5;26",
	truecolor: "38;2;41;82;204",
};

/** `s` in a tone, as SGR codes; nothing at all with colour off. */
export function paint(s: string, tone: Tone, ctx: AnsiContext): string {
	if (ctx.color === "none" || !s || tone === "plain") return s;
	const code = tone === "dim" ? "2" : tone === "bold" ? "1" : LINK[ctx.color];
	return `\x1b[${code}m${s}\x1b[0m`;
}

/** `s` as an OSC 8 link to `href` when the terminal opens them, else as is. */
export const link = (s: string, href: string | undefined, ctx: AnsiContext) =>
	href && ctx.osc8 && s ? `\x1b]8;;${cleanLine(href)}\x1b\\${s}\x1b]8;;\x1b\\` : s;

/** A run of one line: its text, tone and link. */
export interface Run {
	text: string;
	tone?: Tone;
	href?: string;
}
/** One line of a widget, as runs. */
export type Row = Run[];

/** A row's width before it's cut. */
export const rowCells = (row: Row) => row.reduce((w, r) => w + cells(cleanLine(r.text)), 0);

/** A row cut to `max` cells (the run that crosses the edge gets the
 *  ellipsis, the rest are dropped), padded to `max` when `fill`, drawn. */
export function draw(row: Row, max: number, ctx: AnsiContext, fill = false): string {
	let out = "";
	let used = 0;
	for (const r of row) {
		const room = max - used;
		if (room <= 0) break;
		const text = truncate(r.text, room, ctx.unicode);
		used += cells(text);
		out += link(paint(text, r.tone ?? "plain", ctx), r.href, ctx);
		if (text !== cleanLine(r.text)) break;
	}
	return fill ? out + " ".repeat(Math.max(0, max - used)) : out;
}

/** The space inside a box at this width, and whether a box fits at all. */
export function inner(ctx: AnsiContext): number {
	const outer = Math.min(ctx.width, MAX_BOX);
	return outer < MIN_BOX ? Math.max(0, ctx.width) : outer - 4;
}

/** A box: the title in its top edge, the rows inside, a dashed border all
 *  round. As wide as its widest row needs, up to the terminal (or MAX_BOX).
 *
 *    ╭┄ title ┄┄┄┄┄┄┄┄╮      +- title --------+
 *    ┆ a row          ┆      | a row          |
 *    ╰┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄╯      +----------------+
 *
 *  Narrower than MIN_BOX, the title and rows print bare, each cut to fit. */
export function frame(title: string, rows: Row[], ctx: AnsiContext): string[] {
	const outer = Math.min(ctx.width, MAX_BOX);
	if (outer < MIN_BOX) {
		const w = Math.max(0, ctx.width);
		return [[{ text: title, tone: "dim" as const }], ...rows].map((r) => draw(r, w, ctx));
	}
	const g = ctx.unicode
		? { tl: "╭", tr: "╮", bl: "╰", br: "╯", h: "┄", v: "┆" }
		: { tl: "+", tr: "+", bl: "+", br: "+", h: "-", v: "|" };
	const room = outer - 4;
	const t = truncate(title, room - 2, ctx.unicode);
	const w = Math.min(room, Math.max(cells(t) + 2, ...rows.map(rowCells)));
	const edge = (s: string) => paint(s, "dim", ctx);
	const top = edge(g.tl + g.h) + " " + paint(t, "dim", ctx) + " " + edge(g.h.repeat(w - cells(t) - 1) + g.tr);
	const bottom = edge(g.bl + g.h.repeat(w + 2) + g.br);
	return [top, ...rows.map((r) => `${edge(g.v)} ${draw(r, w, ctx, true)} ${edge(g.v)}`), bottom];
}

/** `s` as lines of at most `max` cells, broken between words (a word longer
 *  than a line gets a line of its own, and `draw` cuts it). Cleaned as one
 *  line first, like `truncate`. For the kinds whose rows are prose (a
 *  quote): the one place a widget wraps rather than cuts. */
export function wrap(s: string, max: number): string[] {
	const out: string[] = [];
	let line = "";
	for (const w of cleanLine(s, { collapse: true }).split(" ").filter(Boolean)) {
		if (line && cells(line) + 1 + cells(w) > max) {
			out.push(line);
			line = w;
		} else line = line ? `${line} ${w}` : w;
	}
	if (line) out.push(line);
	return out;
}
