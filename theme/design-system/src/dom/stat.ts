// Stat and Stats' runtime twins (components/Stat.astro, Stats.astro).
import { cx } from "../lib/cx";
import { h, type Attrs } from "./h";
import { mono } from "./mono";

export interface StatProps extends Attrs {
	as?: string;
	value: string;
	label?: string;
	variant?: "pair" | "numeral";
	class?: string;
}

export function stat(p: StatProps): HTMLElement {
	const { as = "div", value, label, variant = "pair", class: className, ...rest } = p;
	const numeral = variant === "numeral";
	return h(
		as,
		{ class: cx("ds-stat", numeral && "ds-stat--variant-numeral", className), ...rest },
		numeral ? h("span", { class: "ds-stat__numeral" }, value) : mono({ variant: "value", size: 1, class: "ds-stat__value" }, value),
		label ? " " : null,
		label ? mono({ variant: numeral ? "caps" : "text", class: "ds-stat__label" }, label) : null,
	);
}

export interface StatsProps extends Attrs {
	class?: string;
}

/** A wrapping row of Stat pairs, a list item each. */
export function stats(items: readonly { label: string; value: string }[], p: StatsProps = {}): HTMLElement {
	const { class: className, ...rest } = p;
	return h("ul", { class: cx("ds-stats", "ds-list-bare", className), ...rest }, ...items.map((it) => stat({ as: "li", value: it.value, label: it.label })));
}
