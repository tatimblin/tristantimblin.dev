// What every kind draws in: the design system's Card as a <figure>, its
// title the header (the <figcaption>, which names the figure), and a body
// that stacks what the kind puts in it. Not clipped, so a long title
// wraps. Built by the DS's runtime twins
// (@whois/design-system/dom), so it is the same markup the Astro
// components render; the /design-system catalogue shows each kind both
// ways and tests/ds-dom.spec.ts checks they match.

import type * as z from "zod/mini";
import { card, cardBody, figure, mono, type Child } from "@whois/design-system/dom";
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

/** A widget's card: `title` in its header, `body` stacked under it. */
export function widgetCard(title: string, ...body: Child[]): HTMLElement {
	const root = card({ as: "figure", headerAs: "figcaption", title, clip: false, class: "chat-widget" }, cardBody({ stack: true }, ...body));
	const caption = root.firstElementChild as HTMLElement;
	caption.id = `chat-widget-title-${++captions}`;
	root.setAttribute("aria-labelledby", caption.id);
	return root;
}

/** The headline: a Figure, its unit beside it; the whole of it a link (to
 *  a new tab) when it has an https one. */
export const headline = (value: string, unit?: string, href?: string) => figure({ unit, href: safeHref(href), newTab: true }, value);

/** A line under the figures, in the label voice, a step stronger than its default dim: it is a sentence to read, not a label. */
export const caption = (text: Child) => mono({ as: "p", variant: "text", size: 1, tone: "secondary" }, text);
