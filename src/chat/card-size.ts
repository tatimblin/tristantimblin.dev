// About how tall a widget's card will be, before the card layer that draws
// it is in (./card-layer.ts): the height of the block that holds its place,
// so the answer doesn't jump when the card comes. Read from the kind and
// the parts alone, with the data unchecked (the layer's schemas check it),
// so nothing here can throw on a shape it doesn't expect. Every number is
// a height measured on the phone's column, in CSS px (12px mono, a
// character 7.2px wide): close for the usual cards, and a long text only
// roughly, by its length in the column's characters.

import type { WidgetEvent } from "@whois/chat-protocol/events";

/** A text line, the gap between a card body's items, and the card's frame
 *  (its header, borders and the body's padding), in CSS px. */
const LINE = 17;
const GAP = 8;
const FRAME = 75;

type Loose = Record<string, unknown>;
const list = (v: unknown): Loose[] => (Array.isArray(v) ? v.filter((x): x is Loose => !!x && typeof x === "object") : []);
/** How many lines `text` takes in `cols` characters. */
const lines = (text: unknown, cols: number) => (typeof text === "string" && text ? Math.ceil(text.length / Math.max(8, cols)) : 0);

/** The items one part puts in the card's body, by height. */
function partItems(p: Loose, cols: number, hero: boolean): number[] {
	const rows = list(p.rows);
	switch (p.type) {
		case "figure":
			// Beside a chart or a grid, it's in their row (./cards/figure.ts).
			return hero ? [] : [20, ...(list(p.stats).length ? [34] : []), ...(p.note ? [18] : [])];
		case "rows": {
			// Its label is a subhead line over it.
			const label = p.label ? 25 : 0;
			const media = rows.find((r) => r.media)?.media as Loose | undefined;
			if (media) {
				// Pictures one size (./cards/rows.ts mediaSize), 12px between them.
				const ratio = typeof media.ratio === "number" && media.ratio > 0 ? media.ratio : 2 / 3;
				return [label + rows.length * Math.round((rows.length === 1 ? 128 : 40) / ratio) + 12 * (rows.length - 1)];
			}
			// The entries form: a row's title, then its detail and its quoted
			// lines, beside a lead column, wrapped at words (so ~4/5 full).
			if (rows.some((r) => r.line || r.next)) {
				const n = (t: unknown) => lines(t, (cols - 10) * 0.8);
				return [label + rows.reduce((h, r) => h + 15 + LINE * (n(r.title) + n(r.detail) + n(r.line) + n(r.next)), 0)];
			}
			// The readout: a line a row, or more where its words wrap.
			return [label + rows.reduce((h, r) => h + LINE * Math.max(1, lines(`${r.lead ?? ""} ${r.title ?? ""} ${r.value ?? ""}`, cols * 0.8)), 0)];
		}
		case "chart":
			return [hero ? 89 : 48 * Math.max(1, list(p.series).length) + 10];
		case "grid":
			return [18 * rows.length + 85];
		case "body":
			return [157];
		case "track":
			return [87];
		default:
			return [LINE];
	}
}

/** The card's height in CSS px, for a widget whose `kind@v` the page draws. */
export function cardHeight(w: WidgetEvent, width: number): number {
	// The characters a line holds: the card's padding off. No width (the
	// chat kept off the page, page.ts): a phone's.
	const cols = Math.floor((width > 0 ? width : 359) / 7.2) - 4;
	const d = (w.data && typeof w.data === "object" ? w.data : {}) as Loose;
	if (w.kind === "theme") return 288;
	if (w.kind === "topics") return 77 + 40 * list(d.items).length;
	const parts = list(d.parts);
	const hero = parts.some((p) => p.type === "figure") && parts.some((p) => p.type === "chart" || p.type === "grid");
	const items = [...parts.flatMap((p) => partItems(p, cols, hero)), ...[d.caption ?? []].flat().map(() => 18)];
	return FRAME + items.reduce((a, b) => a + b, 0) + GAP * Math.max(0, items.length - 1);
}
