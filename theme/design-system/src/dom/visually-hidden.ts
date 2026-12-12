// VisuallyHidden's runtime twin (components/VisuallyHidden.astro).
import { cx } from "../lib/cx";
import { NEW_TAB_CUE } from "../lib/new-tab";
import { h, type Attrs, type Child } from "./h";

export interface VisuallyHiddenProps extends Attrs {
	as?: string;
	class?: string;
}

export function visuallyHidden(p: VisuallyHiddenProps = {}, ...children: Child[]): HTMLElement {
	const { as = "p", class: className, ...rest } = p;
	return h(as, { class: cx("ds-visually-hidden", className), ...rest }, ...children);
}

/** The words after a link that opens in a new tab (lib/new-tab.ts). */
export const newTabCue = () => visuallyHidden({ as: "span" }, NEW_TAB_CUE);
