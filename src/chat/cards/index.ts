// The cards the page draws, by `kind@v`: card@1, its frame of parts
// (./frame.ts), and the two specials that are their own kinds, theme@2 and
// topics@1. The tools draw nothing else; an old kind kept in a session or
// a moment comes upgraded to card@1 (@whois/chat-protocol/parts/upgrade,
// on the Worker). A kind the page doesn't draw, or data that doesn't fit,
// shows the widget's `text` instead (protocol v2's fallback).

import { readWith, type WidgetEvent } from "@whois/chat-protocol/events";
import { Frame, readFrame } from "@whois/chat-protocol/parts/frame";
import { el, type Act } from "../dom";
import type { Drawn } from "./card";
import { frame } from "./frame";
import { themeCard } from "./theme";
import { topicsCard } from "./topics";

// What keeps the newest now playing card live (its stream, its ticking
// bar): only a card this layer draws needs it, so it comes with the layer.
export { liveTracks } from "../live-track";

/** The kinds the page draws. */
export const DRAWN: ReadonlyMap<string, Drawn> = new Map([themeCard, topicsCard, ["card@1", { schema: Frame, read: readFrame, render: (d) => frame(d as Frame) }]]);

/** A widget's data as the page reads it, or null when it doesn't draw the
 *  kind or the data doesn't fit. */
export const widgetData = <T = unknown>(w: WidgetEvent) => readWith<T>(DRAWN, w);

/** A widget event as DOM: its kind's card, or its plain text (an error's
 *  dimmed). The card carries `data-kind` (`kind@v`) and, when the data
 *  names one, `data-name`: the hooks tests and styles key off. */
export function renderWidget(w: WidgetEvent, act?: Act): HTMLElement {
	const render = w.status === "ready" ? DRAWN.get(`${w.kind}@${w.v}`)?.render : undefined;
	const data = render ? widgetData<{ name?: string }>(w) : null;
	if (!render || data === null) return el("p", w.status === "error" ? "chat-text chat-dim" : "chat-text", w.text);
	const card = render(data, w.text, act);
	card.dataset.kind = `${w.kind}@${w.v}`;
	if (data.name) card.dataset.name = data.name;
	const out = el("div", "chat-slot");
	out.append(card);
	return out;
}
