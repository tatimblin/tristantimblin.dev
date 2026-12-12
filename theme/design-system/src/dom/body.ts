// Body's runtime twin (components/Body.astro, through Text.astro): the
// reading role, a paragraph in the body ink unless told otherwise. Covers
// `as`, `variant` and `class`; no other Text prop.
import { cx } from "../lib/cx";
import { h, type Attrs, type Child } from "./h";

export interface BodyProps extends Attrs {
	as?: string;
	variant?: "default" | "primary" | "body" | "secondary" | "tertiary";
	class?: string;
}

export function body(p: BodyProps = {}, ...children: Child[]): HTMLElement {
	const { as = "p", variant = "body", class: className, ...rest } = p;
	const cls = cx("ds-text", "ds-text--size-3", variant !== "default" && `ds-text--variant-${variant}`, "ds-body", className);
	return h(as, { class: cls, ...rest }, ...children);
}
