// Mono's runtime twin (components/Mono.astro): the same classes, from the
// same props.
import { cx } from "../lib/cx";
import { h, type Attrs, type Child } from "./h";

export interface MonoProps extends Attrs {
	as?: string;
	variant?: "caps" | "text" | "value" | "title";
	size?: 0 | 1;
	tone?: "primary" | "secondary" | "tertiary" | "accent";
	truncate?: boolean;
	class?: string;
}

export function mono(p: MonoProps = {}, ...children: Child[]): HTMLElement {
	const { as = "span", variant = "caps", size = 0, tone, truncate = false, class: className, ...rest } = p;
	const cls = cx(
		"ds-mono",
		`ds-mono--variant-${variant}`,
		(variant === "caps" || variant === "title") && "ds-caps",
		size !== 0 && `ds-mono--size-${size}`,
		tone && `ds-mono--tone-${tone}`,
		truncate && "ds-mono--truncate-true",
		className,
	);
	return h(as, { class: cls, ...rest }, ...children);
}
