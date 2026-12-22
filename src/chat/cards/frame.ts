// A frame as a card: its title in the header, then each part's elements in
// order, then its caption's lines. One source, so no wrappers: the parts
// sit in the card's body as the old kinds' elements did. A figure beside a
// chart, a grid or a body draws as the hero row (./figure.ts): a page rule,
// not a field.

import type { Frame } from "@whois/chat-protocol/parts/frame";
import { caption, widgetCard } from "./card";
import { drawPart } from "./parts";

/** The card, a track in it as of `now` (unix ms). */
export function frame(f: Frame, now = Date.now()): HTMLElement {
	const beside = f.parts.some((p) => p.type === "chart" || p.type === "grid" || p.type === "body");
	const lines = typeof f.caption === "string" ? [f.caption] : (f.caption ?? []);
	return widgetCard(f.title, ...f.parts.flatMap((p) => drawPart(p, beside, now)), ...lines.map((l) => caption(l)));
}
