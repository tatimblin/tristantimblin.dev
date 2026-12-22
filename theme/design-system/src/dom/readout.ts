// Readout's runtime twin (components/Readout.astro): rows of label, value
// and detail on one grid, a label a link when it has an href.
import { cx } from "../lib/cx";
import { NEW_TAB_REL } from "../lib/new-tab";
import { anchor } from "./anchor";
import { h, type Attrs } from "./h";
import { newTabCue } from "./visually-hidden";

export interface ReadoutItem {
	label: string;
	value?: string;
	detail?: string;
	href?: string;
	/** This row's link opens in a new tab, and says so. */
	newTab?: boolean;
	/** A thin bar beside the value, this share (0 to 1) of the bars' column. */
	bar?: number;
}

export interface ReadoutProps extends Attrs {
	empty?: string;
	class?: string;
}

export function readout(items: readonly ReadoutItem[], p: ReadoutProps = {}): HTMLElement {
	const { empty, class: className, ...rest } = p;
	const rows = items.map((it) =>
		h(
			"li",
			{ class: "ds-readout__row" },
			it.href
				? anchor({ class: "ds-readout__label", href: it.href, ...(it.newTab ? { target: "_blank", rel: NEW_TAB_REL } : {}) }, it.label, it.newTab ? newTabCue() : null)
				: h("span", { class: "ds-readout__label" }, it.label),
			it.value ? " " : null,
			it.value ? h("span", { class: "ds-readout__value" }, it.value) : null,
			it.detail ? " " : null,
			it.detail ? h("span", { class: "ds-readout__detail" }, it.detail) : null,
			it.bar !== undefined ? h("span", { class: "ds-readout__bar", "aria-hidden": "true", style: `--readout-bar:${it.bar}` }) : null,
		),
	);
	if (!items.length && empty) rows.push(h("li", { class: "ds-readout__row ds-readout__row--empty" }, empty));
	return h("ul", { class: cx("ds-readout", "ds-list-bare", className), ...rest }, ...rows);
}
