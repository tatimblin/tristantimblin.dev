// The bare widget's frame, shared by the kinds for now: a dashed box with its
// title as the caption. Item 9 replaces the kinds with DS components; until
// then each kind fills this frame with its own rows.

import { el, linkTo } from "../dom";

let captions = 0;

/** A widget's box: a <figure> named by its title, its <figcaption>. `name`
 *  is its styling hook (`tw-biking`). */
export function frame(name: string, title: string): HTMLElement {
	const box = el("figure", `tw-box tw-${name}`);
	const caption = el("figcaption", "tw-title", title);
	caption.id = `tw-title-${++captions}`;
	box.setAttribute("aria-labelledby", caption.id);
	box.append(caption);
	return box;
}

/** The headline figure, a link when it has an https one. */
export const headline = (value: string, href?: string) => linkTo(href, "tw-value", value) ?? el("div", "tw-value", value);

/** A few label-value figures on one row that wraps ("rides 1,135 · average
 *  10 mph"). */
export function figures(items: { label: string; value: string }[]): HTMLElement {
	const ul = el("ul", "tw-figures");
	for (const it of items) {
		const li = el("li");
		li.append(el("span", "tw-label", it.label), " ", el("span", "tw-item-value", it.value));
		ul.append(li);
	}
	return ul;
}
