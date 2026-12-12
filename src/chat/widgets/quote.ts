// quote@1 as DOM: the meta line (a link to the whole post, in a new tab),
// then each quote as a DS Blockquote: its words as Body, and where they're
// from as the attribution footer, a link to that section in a new tab.

import { anchor, blockquote, body, mono, newTabCue } from "@whois/design-system/dom";
import { NEW_TAB_REL } from "@whois/design-system/lib/new-tab";
import type { QuoteData } from "../../../worker/src/widgets/quote";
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
