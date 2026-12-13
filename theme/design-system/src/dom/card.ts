// Card, CardHeader and CardBody's runtime twins (components/Card*.astro):
// the same markup from the same props. The header's `title` is the prop
// only; the `meta` and `title` slots have no twin yet.
import { cx } from "../lib/cx";
import { h, type Attrs, type Child } from "./h";
import { mono } from "./mono";

export interface CardHeaderProps extends Attrs {
	as?: string;
	title?: string;
	squeeze?: "meta" | "title";
	class?: string;
}

export function cardHeader(p: CardHeaderProps = {}, ...children: Child[]): HTMLElement {
	const { as = "div", title, squeeze = "meta", class: className, ...rest } = p;
	const cls = cx("ds-card-header", squeeze === "title" && "ds-card-header--squeeze-title", className);
	return h(as, { class: cls, ...rest }, title ? mono({ variant: "title", class: "ds-card-header__title" }, title) : null, ...children);
}

export interface CardProps extends Attrs {
	as?: string;
	chrome?: boolean;
	clip?: boolean;
	title?: string;
	squeeze?: "meta" | "title";
	headerAs?: string;
	class?: string;
}

/** A card: its header first when it has a `title`, then `children`. */
export function card(p: CardProps = {}, ...children: Child[]): HTMLElement {
	const { as = "div", chrome = true, clip = true, title, squeeze, headerAs, class: className, ...rest } = p;
	// Card renders through Box, which leads with its own class.
	const cls = cx("ds-box", cx("ds-card", !chrome && "ds-card--chrome-false", chrome && !clip && "ds-card--clip-false", className));
	return h(as, { class: cls, ...rest }, title ? cardHeader({ as: headerAs, title, squeeze }) : null, ...children);
}

export interface CardBodyProps extends Attrs {
	as?: string;
	stack?: boolean;
	class?: string;
}

export function cardBody(p: CardBodyProps = {}, ...children: Child[]): HTMLElement {
	const { as = "div", stack = false, class: className, ...rest } = p;
	return h(as, { class: cx("ds-card-body", stack && "ds-card-body--stack", className), ...rest }, ...children);
}
