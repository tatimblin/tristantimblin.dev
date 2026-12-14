// stat@1 as DOM: the headline Figure with its unit, the secondary figures
// as a row of Stat pairs, then the caption.

import { stats } from "@whois/design-system/dom";
import { stat } from "@whois/chat-protocol/cards/stat";
import { caption, headline, renderer, widgetCard } from "./card";

export const statCard = renderer(stat, (d) =>
	widgetCard(d.title, headline(d.display, d.unit, d.href), d.items?.length ? stats(d.items) : null, d.caption ? caption(d.caption) : null),
);
