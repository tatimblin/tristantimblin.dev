// list@1 as DOM: a Readout, one row per item (its label, a link to a new
// tab when it has one, then its value and a dim detail) in the columns of
// one grid, so the values line up; then the caption. No headline.

import { readout } from "@whois/design-system/dom";
import type { ListData } from "../../../worker/src/widgets/list";
import { safeHref } from "../format";
import { caption, widgetCard } from "./card";

export function renderList(d: ListData): HTMLElement {
	const items = d.items.map((it) => ({ ...it, href: safeHref(it.href) }));
	return widgetCard(d.title, readout(items, { empty: "none", newTab: true }), d.caption ? caption(d.caption) : null);
}
