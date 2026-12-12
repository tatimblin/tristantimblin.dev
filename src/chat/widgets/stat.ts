// stat@1 as DOM: the headline Figure with its unit, the secondary figures
// as a row of Stat pairs, then the caption.

import { stats } from "@whois/design-system/dom";
import type { StatData } from "../../../worker/src/widgets/stat";
import { caption, headline, widgetCard } from "./card";

export function renderStat(d: StatData): HTMLElement {
	return widgetCard(d.title, headline(d.value, d.unit, d.href), d.items?.length ? stats(d.items) : null, d.caption ? caption(d.caption) : null);
}
