// The cards the page draws, by `kind@v`. A kind in STYLED has its own
// renderer, in its own module, built from the design system's components
// (./card.ts); every other kind in CARDS is drawn as a skeleton
// (./skeleton.ts), so a new kind shows on the page with no change here. A
// kind the client doesn't know, or data that doesn't fit, shows the
// widget's `text` instead (protocol v2's fallback).

import { CARDS } from "@whois/chat-protocol/cards";
import { widgetData, type WidgetEvent } from "@whois/chat-protocol/events";
import { el, type Act } from "../dom";
import { bodyCard } from "./body";
import { calendarCard } from "./calendar";
import type { Render } from "./card";
import { entriesCard } from "./entries";
import { listCard } from "./list";
import { quoteCard } from "./quote";
import { seriesCard } from "./series";
import { renderSkeleton } from "./skeleton";
import { statCard } from "./stat";
import { tallyCard } from "./tally";
import { promptCard } from "./prompt";
import { themeCard } from "./theme";
import { topicsCard } from "./topics";
import { trackCard } from "./track";
import { wrappedCard } from "./wrapped";
import { writingCard } from "./writing";

/** The kinds with a designed card. */
export const STYLED: ReadonlyMap<string, Render> = new Map([statCard, tallyCard, listCard, quoteCard, themeCard, promptCard, trackCard, wrappedCard, seriesCard, bodyCard, calendarCard, writingCard, entriesCard, topicsCard]);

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
