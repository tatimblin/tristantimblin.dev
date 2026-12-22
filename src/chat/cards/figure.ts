// A figure part as DOM: the headline Figure with its unit (a link to a new
// tab when it has an https one), its figures (the target, the comparison and
// the stats) as lines of label and value on the rows' own grid (./rows.ts),
// so they share the lists' right edge, then the window it covers and its note.

import type { Child } from "@whois/design-system/dom";
import { tallyFigures, windowWords } from "@whois/chat-protocol/cards/tally";
import type { FigurePart } from "@whois/chat-protocol/parts/figure";
import { caption, headline } from "./card";
import { rowList } from "./rows";

export function figurePart(p: Omit<FigurePart, "type">): Child[] {
	const figures = tallyFigures({ target: p.target, compare: p.compare, items: p.stats });
	// Unparsed (the catalogue's fixtures), a missing `exact` says "not exact", as tally@1's did.
	const window = p.window && windowWords(p.metric, { window: p.window, exact: !!p.exact });
	return [
		p.display ? headline(p.display, p.unit, p.href) : null,
		figures.length ? rowList(figures.map((f) => ({ title: f.label, value: f.value })), "is-stats") : null,
		window ? caption(window) : null,
		p.note ? caption(p.note) : null,
	];
}
