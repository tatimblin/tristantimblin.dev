// tally@1 as DOM, in stat's shape: the count as the headline Figure with its
// unit, the target, comparison and items as a row of Stat pairs, then the
// window it covers (rolling, so far, not exact: said) and the caption.

import { stats } from "@whois/design-system/dom";
import { tally, tallyFigures, tallyWindow, unitFor } from "@whois/chat-protocol/cards/tally";
import { caption, headline, renderer, widgetCard } from "./card";

export const tallyCard = renderer(tally, (d) => {
	const figures = tallyFigures(d);
	return widgetCard(d.title, headline(d.display, unitFor(d), d.href), figures.length ? stats(figures) : null, caption(tallyWindow(d)), d.caption ? caption(d.caption) : null);
});
