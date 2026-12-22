// A rows part as DOM, under its label (a caption) when it has one. Rows
// with a lead, a line or a post, or with nothing but their titles, are an
// ordered list on a two-column grid: the lead (a score, a month, a read
// count) in a fixed column on the left, the title beside it, a link when it
// has one (a post opens here as a sheet over the chat, at the line when it
// has one; a link to this site in the same tab; any other in a new tab);
// under the title a dim detail, then the row's line in a Blockquote, in
// italics, the sentence after it lighter. Any other rows are a Readout:
// the title (a link by the same rule), the value and a dim detail in the
// columns of one grid, so the values line up, a row's `bar` a thin bar
// beside its value (the Readout's; drawn in this form only); "none" when there are
// no rows.
// In the images form the picture takes the lead's column (40px, one size a
// card, an empty slot where a row has none, so the titles line up; one
// row's 128px), and the lead goes under the title with the value and detail.

import { anchor, blockquote, body, h, mono, newTabCue, readout, type Child } from "@whois/design-system/dom";
import { NEW_TAB_REL } from "@whois/design-system/lib/new-tab";
import type { Row, RowsPart } from "@whois/chat-protocol/parts/rows";
import { onSite, safeHref } from "../format";
import { articlePath } from "../sheet";
import { caption } from "./card";

/** A row's link: the tray for a post, else its https link, in a new tab
 *  when it leaves the site. */
function title(r: Row) {
	const tray = r.slug && articlePath({ slug: r.slug, anchor: r.anchor, text: r.line });
	if (tray) return anchor({ href: tray }, r.title);
	const href = safeHref(r.href);
	if (!href) return r.title;
	return onSite(href) ? anchor({ href }, r.title) : anchor({ href, target: "_blank", rel: NEW_TAB_REL }, r.title, newTabCue());
}

/** The rows as one grid, a lead column on the left. */
const entryList = (rows: Row[]) =>
	h(
		"ol",
		{ class: "chat-entries" },
		...rows.map((r) =>
			h(
				"li",
				{ class: "chat-entries__row" },
				mono({ as: r.date ? "time" : "span", ...(r.date ? { datetime: r.date } : {}), variant: "text", tone: "secondary", class: "chat-entries__lead" }, r.lead ?? ""),
				h(
					"div",
					{ class: "chat-entries__entry" },
					body({ as: "span" }, title(r)),
					r.detail ? mono({ as: "span", variant: "text", size: 1, tone: "tertiary", class: "chat-entries__meta" }, r.detail) : null,
					r.line
						? blockquote(
								{ class: "chat-entries__quote" },
								body({}, h("em", { class: "chat-entries__line" }, r.line), r.next ? h("span", { class: "chat-entries__next" }, ` ${r.next}`) : null),
							)
						: null,
				),
			),
		),
	);

/** The images form's picture size, set before one loads: 40px wide (a
 *  lone row's 128px), its height from the first picture's ratio (2:3 with
 *  none). The catalogue's twin reads it too. */
export function mediaSize(rows: Pick<Row, "media">[]) {
	const width = rows.length === 1 ? 128 : 40;
	const height = Math.round(width / (rows.find((r) => r.media)?.media!.ratio ?? 2 / 3));
	return { width, height, style: `aspect-ratio: ${width} / ${height}` };
}

/** The images form: a column of pictures, an empty slot where a row has
 *  none; the lead, value and detail one line under the title. */
function imageList(rows: Row[]) {
	const { width, height, style: size } = mediaSize(rows);
	return h(
		"ol",
		{ class: `chat-entries chat-entries--images${rows.length === 1 ? " is-large" : ""}` },
		...rows.map((r) => {
			const src = safeHref(r.media?.src);
			const said = [r.lead && (r.date ? h("time", { datetime: r.date }, r.lead) : r.lead), r.value, r.detail].filter((x) => !!x);
			const about = said.flatMap((x, i) => (i ? [" · ", x] : [x]));
			return h(
				"li",
				{ class: "chat-entries__row" },
				src
					? h("img", { class: "chat-entries__media", src, alt: r.media!.alt ?? "", width, height, loading: "lazy", decoding: "async", style: size })
					: h("span", { class: "chat-entries__media", "aria-hidden": "true", style: size }),
				h(
					"div",
					{ class: "chat-entries__entry" },
					body({ as: "span" }, title(r)),
					about.length ? mono({ as: "span", variant: "text", size: 1, tone: "tertiary", class: "chat-entries__meta" }, ...about) : null,
				),
			);
		}),
	);
}

/** A lead column: a row has a lead, a line or a post, or every row is a title alone. */
export const led = (rows: Row[]) => rows.some((r) => r.lead || r.line || r.slug) || (rows.length > 0 && rows.every((r) => !r.value && !r.detail));

export function rowsPart(p: RowsPart): Child[] {
	// One row with no picture needs no empty slot to line up with: drawn dense.
	const list =
		p.form === "images" && (p.rows.length > 1 || p.rows[0]?.media)
			? imageList(p.rows)
			: led(p.rows)
				? entryList(p.rows)
				: readout(
						p.rows.map((r) => {
							const href = safeHref(r.href);
							return { label: r.title, value: r.value, detail: r.detail, href, newTab: !!href && !onSite(href), bar: r.bar };
						}),
						{ empty: "none" },
					);
	return [p.label ? caption(p.label) : null, list];
}
