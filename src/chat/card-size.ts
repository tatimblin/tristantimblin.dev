// About how tall a widget's card will be, before the card layer that draws
// it is in (./card-layer.ts): the height of the block that holds its place,
// so the answer doesn't jump when the card comes. Read from the kind and
// the parts alone, with the data unchecked (the layer's schemas check it),
// so nothing here can throw on a shape it doesn't expect. Every number is
// a height measured on the phone's column, in CSS px (12px mono, a
// character 7.2px wide): close for the usual cards, and a long text only
// roughly, by its length in the column's characters.

import type { WidgetEvent } from "@whois/chat-protocol/events";
import { FOOT_MAX } from "./format";

/** A row of the card's grid (chat.css --row), and the gap between its parts. */
const LINE = 18;
const HALF = LINE / 2;
/** The title's row, the foot's, and half a row inside each. */
const FRAME = LINE * 3;

type Loose = Record<string, unknown>;
const list = (v: unknown): Loose[] => (Array.isArray(v) ? v.filter((x): x is Loose => !!x && typeof x === "object") : []);
const len = (v: unknown) => (typeof v === "string" ? v.length : 0);
/** How many lines `n` characters take in `cols`. */
const lines = (n: number, cols: number) => Math.ceil(n / Math.max(8, cols));
const sum = (ns: number[], gap = 0) => ns.reduce((a, b) => a + b, 0) + gap * Math.max(0, ns.length - 1);

/** Rows: a picture each; or a title, its detail and its quoted lines, half a row apart; or a line each. */
function rowsHeight(rows: Loose[], cols: number): number {
	const media = rows.find((r) => r.media)?.media as Loose | undefined;
	if (media) {
		const ratio = typeof media.ratio === "number" && media.ratio > 0 ? media.ratio : 2 / 3;
		return rows.length * Math.round((rows.length === 1 ? 144 : 36) / ratio) + HALF * (rows.length - 1);
	}
	// What the reading at the right edge leaves the rest.
	const left = (r: Loose) => cols - Math.max(len(r.value), len(r.lead)) - 2;
	if (rows.some((r) => r.lead || r.line || r.slug))
		return sum(rows.map((r) => LINE * (lines(len(r.title), left(r)) + lines(len(r.detail), cols) + lines(len(r.line) + len(r.next), (cols - 2) * 0.9)) + (r.line ? 8 : 0)), HALF);
	// A linked row is taller, for the tap.
	return sum(rows.map((r) => (len(r.title) + len(r.detail) + 2 > left(r) ? 2 : 1) * LINE), rows.some((r) => r.href) ? 8 : 0);
}

/** The body's side: when it finished, the headline, the figures, the legend. */
function sideHeight(p: Loose, cols: number): number {
	const text = [
		p.live ? lines(26, cols) : 0,
		p.headline ? 2 : 0,
		list(p.stats).length,
		sum(list(p.legend).map((l) => 1 + lines(len(l.value), cols))),
	];
	return sum(text.filter((n) => n > 0).map((n) => n * LINE), LINE);
}

/** One part's height. */
function partHeight(p: Loose, cols: number): number {
	switch (p.type) {
		case "figure": {
			const stats = list(p.stats).length + (p.compare ? 1 : 0) + (p.target ? 1 : 0);
			// The headline is 20px type: 12px a character.
			const head = p.display ? HALF + 27 * lines(len(p.display) + len(p.unit) * 0.6, cols * 0.6) : 0;
			return head + LINE * (stats + (p.note ? (stats ? 2 : 1) : 0));
		}
		case "rows": {
			const rows = list(p.rows);
			return (p.label ? LINE : 0) + (rows.length ? rowsHeight(rows, cols) : LINE);
		}
		case "chart":
			// Stacked: the bars over their months, then a line a series.
			if (p.stack) return 72 + LINE * (2 + list(p.series).length);
			// One line the card's width, over its ends; or a line a series, by its name.
			return p.ends ? 54 : sum(list(p.series).map(() => 36), HALF);
		case "grid":
			return LINE * (list(p.rows).length + 1 + (list(p.legend).length ? 1 : 0));
		case "body":
			return Math.max(157, sideHeight(p, cols - 24));
		case "track":
			return (p.art || p.artists || p.album ? LINE * 3 : LINE * 2) + HALF + (p.durationMs ? LINE : 0) + (p.history ? LINE * lines(56, cols) : 0);
		default:
			return LINE;
	}
}

/** The card's height in CSS px, for a widget whose `kind@v` the page draws. */
export function cardHeight(w: WidgetEvent, width: number): number {
	// The characters a line holds: the card's padding off. No width (the
	// chat kept off the page, page.ts): a phone's.
	const cols = Math.floor((width > 0 ? width : 359) / 7.2) - 4;
	const d = (w.data && typeof w.data === "object" ? w.data : {}) as Loose;
	if (w.kind === "theme") return 234;
	if (w.kind === "topics") return 77 + 40 * list(d.items).length;
	const parts = list(d.parts);
	// The caption's last line is the foot's when it fits (./cards/frame.ts).
	const caption = [d.caption ?? []].flat();
	const said = caption.slice(0, len(caption.at(-1)) > FOOT_MAX ? undefined : -1);
	// A row between parts, but none between a grid's legend and the figures under it.
	const gaps = parts.filter((p, i) => i > 0 && !(p.type === "figure" && !p.display && list(parts[i - 1]!.legend).length)).length + (parts.length && said.length ? 1 : 0);
	return FRAME + sum(parts.map((p) => partHeight(p, cols))) + LINE * (sum(said.map((s) => lines(len(s), cols))) + gaps);
}
