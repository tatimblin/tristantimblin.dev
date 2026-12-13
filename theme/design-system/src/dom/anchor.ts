// Anchor's runtime twin (components/Anchor.astro), for the variants the
// runtime draws: the default link and `ink`. The arrow and external-mark
// variants (an icon in an inline style) have no twin yet.
import { cx } from "../lib/cx";
import { h, type Attrs, type Child } from "./h";

export interface AnchorProps extends Attrs {
	href?: string;
	variant?: "default" | "ink";
	class?: string;
}

export function anchor(p: AnchorProps = {}, ...children: Child[]): HTMLElement {
	const { href, variant = "default", class: className, ...rest } = p;
	const cls = cx("ds-anchor", "ds-control", variant !== "default" && `ds-anchor--variant-${variant}`, className);
	return h("a", { class: cls, href, ...rest }, ...children);
}
