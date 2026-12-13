// The quote cards as DOM. quote@1: the meta line (a link to the whole post,
// in a new tab), then each quote as a DS Blockquote: its words as Body, and
// where they're from as the attribution footer, a link to that section in a
// new tab. quote@2: one line, its footer a link that reads the post here, as
// a sheet over the chat.

import { anchor, blockquote, body, mono, newTabCue } from "@whois/design-system/dom";
import { NEW_TAB_REL } from "@whois/design-system/lib/new-tab";
import type { QuoteData, QuoteLineData } from "../../../worker/src/widgets/quote";
import { safeHref } from "../format";
import { articlePath } from "../sheet";
import { caption, widgetCard } from "./card";

/** Words that link to a new tab when `href` is https, else just the words. */
const linked = (text: string, href: string | undefined) => {
	const safe = safeHref(href);
	return safe ? anchor({ href: safe, target: "_blank", rel: NEW_TAB_REL }, text, newTabCue()) : text;
};

export function renderQuote(d: QuoteData): HTMLElement {
	return widgetCard(
		d.title,
		d.meta ? caption(linked(d.meta, d.href)) : null,
		...d.items.map((it) => blockquote({}, body({}, it.text), it.cite ? mono({ as: "footer" }, linked(it.cite, it.href)) : null)),
	);
}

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
