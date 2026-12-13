// Blockquote's runtime twin (components/Blockquote.astro): the quote's
// bar and ink; the words go in as a Body (./body.ts), an attribution as a
// `footer` Mono.
import { cx } from "../lib/cx";
import { h, type Attrs, type Child } from "./h";

export interface BlockquoteProps extends Attrs {
	class?: string;
}

export function blockquote(p: BlockquoteProps = {}, ...children: Child[]): HTMLElement {
	const { class: className, ...rest } = p;
	return h("blockquote", { class: cx("ds-blockquote", className), ...rest }, ...children);
}
