// A figure part as DOM. Alone, stacked: the headline Figure with its unit
// (a link to a new tab when it has an https one), its figures as a row of
// Stat pairs (the target, the comparison and the stats), then the window
// it covers and its note. Beside a chart, a grid or a body (./frame.ts
// decides), the headline and the figures share one row, the hero.

import { h, stats, type Child } from "@whois/design-system/dom";
import { tallyFigures, windowWords } from "@whois/chat-protocol/cards/tally";
import type { FigurePart } from "@whois/chat-protocol/parts/figure";
import { caption, headline } from "./card";

type Figures = readonly { label: string; value: string }[];

/** The headline and the figures in one row, or null with neither. */
export function hero(display?: string, unit?: string, href?: string, figures?: Figures): HTMLElement | null {
	if (!display && !figures?.length) return null;
	return h("div", { class: "chat-hero" }, display ? headline(display, unit, href) : null, figures?.length ? stats(figures) : null);
}

export function figurePart(p: FigurePart, beside: boolean): Child[] {
	const figures = tallyFigures({ target: p.target, compare: p.compare, items: p.stats });
	// Unparsed (the catalogue's fixtures), a missing `exact` says "not exact", as tally@1's did.
	const window = p.window && windowWords(p.metric, { window: p.window, exact: !!p.exact });
	const head = beside
		? [hero(p.display, p.unit, p.href, figures)]
		: [p.display ? headline(p.display, p.unit, p.href) : null, figures.length ? stats(figures) : null];
	return [...head, window ? caption(window) : null, p.note ? caption(p.note) : null];
}
