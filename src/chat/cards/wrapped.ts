// wrapped@1 as DOM, from the design system's pieces and no CSS of its own:
// the minutes as the headline Figure, the totals as Stats, then each ranked
// list (top artists, top songs) as a caption over a Readout, then the top
// album and the late-night line, then what the figures cover.

import { readout, stats } from "@whois/design-system/dom";
import { wrapped, wrappedLines, wrappedLists } from "@whois/chat-protocol/cards/wrapped";
import { caption, headline, renderer, widgetCard } from "./card";

export const wrappedCard = renderer(wrapped, (d) =>
	widgetCard(
		d.title,
		headline(d.display, d.unit),
		d.items?.length ? stats(d.items) : null,
		...wrappedLists(d).flatMap((l) => [caption(l.label), readout(l.rows, { empty: "none" })]),
		...wrappedLines(d).map((line) => caption(line)),
		d.caption ? caption(d.caption) : null,
	),
);
