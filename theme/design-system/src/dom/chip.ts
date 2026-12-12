// Chip's runtime twin (components/Chip.astro): a chip, a chip button
// (as="button") or a chip link (as="a").
import { cx } from "../lib/cx";
import { h, type Attrs, type Child } from "./h";

export interface ChipProps extends Attrs {
	as?: string;
	variant?: "box" | "arrow";
	tone?: "accent";
	class?: string;
}

export function chip(p: ChipProps = {}, ...children: Child[]): HTMLElement {
	const { as = "span", variant = "box", tone, class: className, ...rest } = p;
	const cls = cx(
		"ds-chip",
		"ds-mono",
		"ds-caps",
		(as === "button" || as === "a") && "ds-control",
		variant !== "box" && `ds-chip--variant-${variant}`,
		tone && `ds-chip--tone-${tone}`,
		className,
	);
	return h(as, { class: cls, ...rest }, ...children);
}
