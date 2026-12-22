// Rows as DOM: every list a card draws, and a figure's stats (./figure.ts),
// on one grid whose columns are the same in every card: a left column (a
// rank, or a picture), the title, a dim detail, and against the card's right
// edge the one reading (the value; the lead, a score or a month, when a row
// has no value). So the readings line up down a card, whatever part each is
// from. The title wraps in its column; a dense
// row's detail is cut at two lines; the reading never breaks.
//
// Dense rows (the default) are a line each, the detail in its own column or
// a `bar` in its place. Entries (rows with a lead, a line or a post, or with
// nothing but their titles) and rows with pictures put the detail under the
// title, then the row's line behind the quote's bar, the sentence after it
// lighter. A title is a link when it has one (a post opens here as a sheet
// over the chat; a link to this site in the same tab; any other in a new
// tab), and its whole row takes the tap. "none" when there are no rows.

import { anchor, h, newTabCue, type Child } from "@whois/design-system/dom";
import { NEW_TAB_REL } from "@whois/design-system/lib/new-tab";
import type { Row, RowsPart } from "@whois/chat-protocol/parts/rows";
import { onSite, safeHref } from "../format";
import { articlePath } from "../sheet";
import { caption } from "./card";

/** A row's title: a link to the tray for a post, else its https link, in a
 *  new tab when it leaves the site. */
function title(r: Row, text: string) {
	const tray = r.slug && articlePath({ slug: r.slug, anchor: r.anchor, text: r.line });
	if (tray) return anchor({ href: tray }, text);
	const href = safeHref(r.href);
	if (!href) return text;
	return onSite(href) ? anchor({ href }, text) : anchor({ href, target: "_blank", rel: NEW_TAB_REL }, text, newTabCue());
}

/** The images form's picture size, set before one loads: two lines of text
 *  wide (a lone row's eight), its height from the first picture's ratio (2:3
 *  with none), so a cover is two lines tall and a poster three. The
 *  catalogue's twin reads it too. */
export function mediaSize(rows: Pick<Row, "media">[]) {
	const width = rows.length === 1 ? 144 : 36;
	const height = Math.round(width / (rows.find((r) => r.media)?.media!.ratio ?? 2 / 3));
	return { width, height, style: `aspect-ratio: ${width} / ${height}` };
}

/** Entries: a row has a lead, a line or a post, or every row is a title alone. */
export const led = (rows: Row[]) => rows.some((r) => r.lead || r.line || r.slug) || (rows.length > 0 && rows.every((r) => !r.value && !r.detail));

/** How a rows part is drawn: its class (chat.css) and whether with pictures.
 *  One row with no picture needs no empty slot to line up with: drawn dense. */
export function rowsKind(p: Pick<RowsPart, "form" | "rows">): { kind: string; images: boolean } {
	const images = p.form === "images" && (p.rows.length > 1 || !!p.rows[0]?.media);
	return { images, kind: images ? (p.rows.length === 1 ? "is-large" : "is-images") : led(p.rows) ? "is-entries" : "is-dense" };
}

/** "01 The Shins", "02 Mitski": each row's number when they're numbered
 *  down the list (a rank, not the title's own), else null. */
export function ranks(rows: Pick<Row, "title">[]): string[] | null {
	const all = rows.map((_, i) => `${String(i + 1).padStart(2, "0")} `);
	return rows.length > 0 && rows.every((r, i) => r.title.startsWith(all[i]!)) ? all : null;
}

/** The rows on the grid. `kind`: a class for how they're drawn (chat.css). */
export function rowList(rows: Row[], kind: string, images = false): HTMLElement {
	const ranked = ranks(rows);
	const size = images ? mediaSize(rows) : undefined;
	const cell = (name: string, ...c: Child[]) => h("span", { class: `chat-rows__${name}` }, ...c);
	return h(
		"ol",
		{ class: `chat-rows ds-list-bare ${kind}` },
		...rows.map((r, i) => {
			const src = size && safeHref(r.media?.src);
			const lead = r.lead && r.date ? h("time", { datetime: r.date }, r.lead) : r.lead;
			// One reading at the edge; a lead beside a value joins the detail.
			const under = r.value ? [lead, r.detail].filter((x) => !!x) : [r.detail].filter((x) => !!x);
			return h(
				"li",
				{ class: "chat-rows__row" },
				src
					? h("img", { class: "chat-rows__media", src, alt: r.media!.alt ?? "", loading: "lazy", decoding: "async", ...size })
					: size
						? h("span", { class: "chat-rows__media", "aria-hidden": "true", style: size.style })
						: ranked && cell("rank", ranked[i]!),
				cell("title", ranked && images ? cell("rank", ranked[i]!) : null, title(r, ranked ? r.title.slice(3) : r.title)),
				" ",
				under.length ? cell("detail", ...under.flatMap((x, n) => (n ? [" · ", x] : [x]))) : null,
				" ",
				r.bar !== undefined ? h("span", { class: "chat-rows__bar", "aria-hidden": "true", style: `--bar:${r.bar}` }) : null,
				r.value ? cell("value", r.value) : lead ? cell("value is-lead", lead) : null,
				r.line ? h("blockquote", { class: "chat-rows__quote" }, r.line, r.next ? cell("next", ` ${r.next}`) : null) : null,
			);
		}),
	);
}

export function rowsPart(p: RowsPart): Child[] {
	const { kind, images } = rowsKind(p);
	return [p.label ? caption(p.label) : null, p.rows.length ? rowList(p.rows, kind, images) : caption("none")];
}
