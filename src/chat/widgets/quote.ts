// The quote card (quote@2) as DOM: one line, its footer a link that reads
// the post here, as a sheet over the chat.

import { anchor, blockquote, body, mono } from "@whois/design-system/dom";
import type { QuoteLineData } from "../../../worker/src/widgets/quote";
import { safeHref } from "../format";
import { articlePath } from "../sheet";
import { widgetCard } from "./card";

/** quote@2 as DOM: one DS Blockquote, its words as Body (the Blockquote's
 *  larger body size), and where they're from as the footer: the post's
 *  title and date, a link to the post's sheet over the chat at the line
 *  (`/chat/<slug>/?q=…#section`, sheet.ts): same-origin, so the site's
 *  ClientRouter takes a plain click and slides the sheet up, while a middle
 *  click, a new tab or no JS land on the same page whole. Where there's no
 *  sheet to read it in (a slug that isn't one), the post's canonical page. */
export function renderQuoteLine(d: QuoteLineData): HTMLElement {
	const href = articlePath(d) ?? safeHref(d.href);
	const from = `${d.post} · ${d.date}`;
	return widgetCard(d.title, blockquote({}, body({}, d.text), mono({ as: "footer" }, href ? anchor({ href }, from) : from)));
}
