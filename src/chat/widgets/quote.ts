// The quote cards as DOM. quote@1: the meta line (a link to the whole post,
// in a new tab), then each quote as a DS Blockquote: its words as Body, and
// where they're from as the attribution footer, a link to that section in a
// new tab. quote@2: one line, its footer a link that reads the post here.

import { anchor, blockquote, body, mono, newTabCue } from "@whois/design-system/dom";
import { NEW_TAB_REL } from "@whois/design-system/lib/new-tab";
import type { ReadAction } from "../../../worker/src/core/events";
import type { QuoteData, QuoteLineData } from "../../../worker/src/widgets/quote";
import type { Act } from "../dom";
import { safeHref } from "../format";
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
 *  title and date, a real link to the passage on the post's canonical page
 *  (crawlable, and what a middle click or a new tab opens). A plain click
 *  reads it here instead: the `read` action, which moves to the post as a
 *  sheet over the chat (src/chat/sheet.ts), the line highlighted. */
export function renderQuoteLine(d: QuoteLineData, act?: Act): HTMLElement {
	const href = safeHref(d.href);
	const link = href ? anchor({ href }, `${d.post} · ${d.date}`) : `${d.post} · ${d.date}`;
	if (act && href && link instanceof HTMLElement) {
		const action: ReadAction = { type: "read", slug: d.slug, url: href, text: d.text, title: d.post, ...(d.anchor ? { anchor: d.anchor } : {}) };
		link.addEventListener("click", (e) => {
			if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
			e.preventDefault();
			act(action, link);
		});
	}
	return widgetCard(d.title, blockquote({}, body({}, d.text), mono({ as: "footer" }, link)));
}
