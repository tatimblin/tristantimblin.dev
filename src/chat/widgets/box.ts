// box@1 as DOM: the proof of concept's widget, drawn as a stat without a
// unit (its value carries one): the headline, its short list as Stat
// pairs, the caption.

import { stats } from "@whois/design-system/dom";
import type { BoxData } from "../../../worker/src/widgets/box";
import { caption, headline, widgetCard } from "./card";

export function renderBox(d: BoxData): HTMLElement {
	return widgetCard(d.title, headline(d.value, undefined, d.href), d.items?.length ? stats(d.items) : null, d.caption ? caption(d.caption) : null);
}
