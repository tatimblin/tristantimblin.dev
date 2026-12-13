// Figure's runtime twin (components/Figure.astro): the number, the caps
// unit, and as a link (href) the whole of it, with the new-tab words last.
import { cx } from "../lib/cx";
import { NEW_TAB_REL } from "../lib/new-tab";
import { h, type Attrs, type Child } from "./h";
import { mono } from "./mono";
import { newTabCue } from "./visually-hidden";

export interface FigureProps extends Attrs {
	as?: string;
	unit?: string;
	href?: string;
	newTab?: boolean;
	class?: string;
}

/** `children` are the number. */
export function figure(p: FigureProps = {}, ...children: Child[]): HTMLElement {
	const { as = "span", unit, href, newTab = false, class: className, ...rest } = p;
	const link = href ? { href, ...(newTab ? { target: "_blank", rel: NEW_TAB_REL } : {}) } : {};
	return h(
		href ? "a" : as,
		{ class: cx("ds-figure", href && "ds-control", className), ...link, ...rest },
		h("span", { class: "ds-figure__num" }, ...children),
		unit ? " " : null,
		unit ? mono({ class: "ds-figure__unit" }, unit) : null,
		href && newTab ? newTabCue() : null,
	);
}
