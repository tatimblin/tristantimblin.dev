// list@1 as DOM: a Readout, one row per item (its label, a link to a new
// tab when it has one, then its value and a dim detail) in the columns of
// one grid, so the values line up; then the caption. No headline.

import { readout } from "@whois/design-system/dom";
import { list } from "@whois/chat-protocol/cards/list";
import { safeHref } from "../format";
import { caption, renderer, widgetCard } from "./card";

export const listCard = renderer(list, (d) => {
	const items = d.items.map((it) => ({ ...it, href: safeHref(it.href) }));
	return widgetCard(d.title, readout(items, { empty: "none", newTab: true }), d.caption ? caption(d.caption) : null);
});
