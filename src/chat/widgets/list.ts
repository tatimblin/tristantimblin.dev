// list@1 as DOM: title, one row per item (its label, a link when it has one,
// then its value and a dim detail) in the columns of one grid, so the values
// line up, then the caption. No headline.

import type { ListData } from "../../../worker/src/widgets/list";
import { el, linkTo } from "../dom";
import { frame } from "./frame";

export function renderList(d: ListData): HTMLElement {
	const box = frame(d.name ?? "list", d.title);
	const ul = el("ul", "tw-rows");
	for (const it of d.items) {
		const li = el("li");
		li.append(linkTo(it.href, "tw-label", it.label) ?? el("span", "tw-label", it.label));
		if (it.value) li.append(" ", el("span", "tw-item-value", it.value));
		if (it.detail) li.append(" ", el("span", "tw-detail", it.detail));
		ul.append(li);
	}
	if (!d.items.length) ul.append(el("li", "tw-detail", "none"));
	box.append(ul);
	if (d.caption) box.append(el("p", "tw-caption", d.caption));
	return box;
}
