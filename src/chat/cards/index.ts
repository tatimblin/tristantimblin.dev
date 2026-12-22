// The cards the page draws, by `kind@v`. A kind in STYLED has a designed
// card: theme@2 and topics@1 their own renderers, card@1 its frame of parts
// (./frame.ts), and the old kinds in UPGRADE (@whois/chat-protocol/parts)
// the frame they upgrade to. Every other kind in CARDS is drawn as a
// skeleton (./skeleton.ts), so a new kind shows on the page with no change
// here. A kind the client doesn't know, or data
// that doesn't fit, shows the widget's `text` instead (protocol v2's
// fallback).

import { card, CARDS } from "@whois/chat-protocol/cards";
import { widgetData, type WidgetEvent } from "@whois/chat-protocol/events";
import type { Frame } from "@whois/chat-protocol/parts/frame";
import { UPGRADE } from "@whois/chat-protocol/parts/upgrade";
import { el, type Act } from "../dom";
import type { Render } from "./card";
import { frame } from "./frame";
import { renderSkeleton } from "./skeleton";
import { themeCard } from "./theme";
import { topicsCard } from "./topics";

/** The kinds with a designed card. */
export const STYLED: ReadonlyMap<string, Render> = new Map([
	themeCard,
	topicsCard,
	[card.key, (d) => frame(d as Frame)],
	...[...UPGRADE].map(([key, up]): [string, Render] => [key, (d) => frame(up(d))]),
]);

/** `kind@v`'s renderer: its styled card, else the skeleton for a kind in
 *  CARDS; undefined for one the client doesn't know. */
export function rendererFor(key: string): Render | undefined {
	const card = CARDS.get(key);
	return STYLED.get(key) ?? (card && ((data, text) => renderSkeleton(card, data, text)));
}

/** A widget event as DOM: its kind's card, or its plain text (an error's
 *  dimmed). The card carries `data-kind` (`kind@v`) and, when the data
 *  names one, `data-name`: the hooks tests and styles key off. */
export function renderWidget(w: WidgetEvent, act?: Act): HTMLElement {
	const render = w.status === "ready" ? rendererFor(`${w.kind}@${w.v}`) : undefined;
	const data = render ? widgetData<{ name?: string }>(w) : null;
	if (!render || data === null) return el("p", w.status === "error" ? "chat-text chat-dim" : "chat-text", w.text);
	const card = render(data, w.text, act);
	card.dataset.kind = `${w.kind}@${w.v}`;
	if (data.name) card.dataset.name = data.name;
	const out = el("div", "chat-slot");
	out.append(card);
	return out;
}
