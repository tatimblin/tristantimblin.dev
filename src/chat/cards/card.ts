// What every kind draws in: the design system's Card as a <figure>, its
// title the header (the <figcaption>, which names the figure), and a body
// that stacks what the kind puts in it. Not clipped, so a long title
// wraps. Built by the DS's runtime twins
// (@whois/design-system/dom), so it is the same markup the Astro
// components render; the /design-system catalogue shows each kind both
// ways and tests/ds-dom.spec.ts checks they match.

import type * as z from "zod/mini";
import { figure, h, mono, type Child } from "@whois/design-system/dom";
import { safeHref } from "../format";
import type { Act } from "../dom";

/** A kind's card from its data (as its schema read it), the widget's
 *  text, and what its questions do when clicked (a kind that asks one:
 *  topics@1), absent where nothing should ask (the catalogue). */
export type Render = (data: unknown, text?: string, act?: Act) => HTMLElement;

/** A kind the page draws: the schema that reads its data (and `read`,
 *  what it can of data the schema refuses), and its renderer. */
export interface Drawn {
	schema: z.ZodMiniType;
	read?: (data: unknown) => unknown;
	render: Render;
}

/** A kind's entry in DRAWN (./index.ts): its `kind@v`, the schema that
 *  reads it (its kind's own, not the kind itself: that would bring every
 *  kind's text into the page), and `fn`, which takes what it reads, so a
 *  renderer can't drift from its card. */
export const renderer = <S extends z.ZodMiniType>(key: string, schema: S, fn: (data: z.output<S>, text?: string, act?: Act) => HTMLElement): readonly [string, Drawn] => [
	key,
	{ schema, render: fn as Render },
];

let captions = 0;

/** A title's words in two tones: what it's from in the ink, the rest soft ("bay wheels" · lifetime). */
export function titled(title: string): Child[] {
	const [from, rest] = titleWords(title);
	return rest ? [from, h("span", { class: "chat-widget__of" }, rest)] : [from];
}

/** The title cut at its first " · ". The catalogue's twin reads it too. */
export function titleWords(title: string): [string, string?] {
	const at = title.indexOf(" · ");
	return at < 0 ? [title] : [title.slice(0, at), title.slice(at)];
}

/** A widget's card, a pane as a terminal draws one: `title` set into the
 *  top rule, `body` stacked in it, `foot` (the period) into the bottom rule. */
export function widgetCard(title: string, body: Child[], foot?: string): HTMLElement {
	const id = `chat-widget-title-${++captions}`;
	return h(
		"figure",
		{ class: "chat-widget", "aria-labelledby": id },
		h("figcaption", { class: "chat-widget__head", id }, h("span", { class: "chat-widget__title" }, ...titled(title))),
		h("div", { class: "chat-widget__body" }, ...body),
		foot ? h("p", { class: "chat-widget__foot" }, foot) : null,
	);
}

/** The headline: a Figure, its unit beside it; the whole of it a link (to
 *  a new tab) when it has an https one. */
export const headline = (value: string, unit?: string, href?: string) => figure({ unit, href: safeHref(href), newTab: true }, value);

/** A line of the card's own words: its window, a note, a list's name. The size of every other line. */
export const caption = (text: Child) => mono({ as: "p", variant: "text", tone: "secondary" }, text);
