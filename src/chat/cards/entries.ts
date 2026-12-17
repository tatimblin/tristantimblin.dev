// entries@1 as DOM, and the list writing@1 draws in too (./writing.ts): one
// row an entry on a two-column grid, its lead (a score, a month) in a fixed
// column on the left and its title beside it, a link when it has one: a
// row with a slug opens the post here as a sheet over the chat (at the
// line, when it has one), any other link opens in a new tab. Under the
// title, a dim meta line, then the row's line in a Blockquote: the line in
// italics, the sentence after it lighter.

import { anchor, blockquote, body, h, mono, newTabCue } from "@whois/design-system/dom";
import { NEW_TAB_REL } from "@whois/design-system/lib/new-tab";
import { entries, type EntryRow } from "@whois/chat-protocol/cards/entries";
import { safeHref } from "../format";
import { articlePath } from "../sheet";
import { caption, renderer, widgetCard } from "./card";

/** A row's link: the tray for a post, else its https link, in a new tab
 *  when `newTab`. */
function title(r: EntryRow, newTab: boolean) {
	const tray = r.slug && articlePath({ slug: r.slug, anchor: r.anchor, text: r.line });
	if (tray) return anchor({ href: tray }, r.title);
	const href = safeHref(r.href);
	if (!href) return r.title;
	return newTab ? anchor({ href, target: "_blank", rel: NEW_TAB_REL }, r.title, newTabCue()) : anchor({ href }, r.title);
}

/** The rows as one grid. */
export const entryList = (rows: EntryRow[], opts: { newTab: boolean }) =>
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
					body({ as: "span" }, title(r, opts.newTab)),
					r.meta ? mono({ as: "span", variant: "text", size: 1, tone: "tertiary", class: "chat-entries__meta" }, r.meta) : null,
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

export const entriesCard = renderer(entries, (d) => widgetCard(d.title, entryList(d.rows, { newTab: true }), d.caption ? caption(d.caption) : null));
