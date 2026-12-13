// The widget kinds the page draws, by `kind@v`: one render function per kind,
// each in its own module, taking the data its kind's schema has read and
// returning its card, built from the design system's components (./card.ts).
// A kind missing here, or data that doesn't fit, shows the widget's `text`
// instead (protocol v2's fallback).

import { chip, newTabCue } from "@whois/design-system/dom";
import { NEW_TAB_REL } from "@whois/design-system/lib/new-tab";
import { widgetData, type Action, type WidgetEvent } from "../../../worker/src/core/events";
import type { BoxData } from "../../../worker/src/widgets/box";
import type { ListData } from "../../../worker/src/widgets/list";
import type { QuoteData, QuoteLineData } from "../../../worker/src/widgets/quote";
import type { StatData } from "../../../worker/src/widgets/stat";
import { byPointer, el, type Act } from "../dom";
import { safeHref } from "../format";
import { renderBox } from "./box";
import { renderList } from "./list";
import { renderQuote, renderQuoteLine } from "./quote";
import { renderSkeleton, SKELETON_KINDS } from "./skeleton";
import { renderStat } from "./stat";

/** A kind's renderer: its data, what a button in it does (absent in the
 *  catalogue, where its buttons do nothing), and the widget's text. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Render = (data: any, act?: Act, text?: string) => HTMLElement;

export const RENDERERS: ReadonlyMap<string, Render> = new Map<string, Render>([
	["box@1", (d: BoxData) => renderBox(d)],
	["stat@1", (d: StatData) => renderStat(d)],
	["list@1", (d: ListData) => renderList(d)],
	["quote@1", (d: QuoteData) => renderQuote(d)],
	["quote@2", (d: QuoteLineData) => renderQuoteLine(d)],
	// Kinds whose cards aren't designed yet: their data, dumped (./skeleton.ts).
	...SKELETON_KINDS.map((key): [string, Render] => [key, (d, _act, text) => renderSkeleton(key, d, text)]),
]);

/** A widget's button as a DS Chip: a chip button that asks, or a chip link
 *  that opens in a new tab (and says so). An `open` with a link that isn't
 *  https is plain text. */
function actionChip(label: string, action: Action, act: Act): HTMLElement {
	if (action.type === "open") {
		const href = safeHref(action.href);
		return href ? chip({ as: "a", href, target: "_blank", rel: NEW_TAB_REL }, label, newTabCue()) : el("span", "", label);
	}
	const title = action.type === "ask" && action.prompt !== label ? action.prompt : undefined;
	const b = chip({ as: "button", type: "button", title }, label);
	b.addEventListener("click", (e) => act(action, byPointer(e) ? b : undefined));
	return b;
}

/** A widget event as DOM: its kind's card (with its buttons, if any, at the
 *  foot of its body), or its plain text (an error's dimmed), or an empty,
 *  hidden placeholder while it loads, so the ready version lands in the
 *  same place. */
export function renderWidget(w: WidgetEvent, act: Act): HTMLElement {
	if (w.status === "loading") {
		const slot = el("div", "chat-slot is-loading");
		slot.hidden = true;
		return slot;
	}
	const render = w.status === "ready" ? RENDERERS.get(`${w.kind}@${w.v}`) : undefined;
	const data = render ? widgetData(w) : null;
	if (!render || data === null) return el("p", w.status === "error" ? "chat-text chat-dim" : "chat-text", w.text);
	const out = el("div", "chat-slot");
	const widget = render(data, act, w.text);
	if (w.actions?.length) {
		const row = el("div", "chat-actions");
		for (const b of w.actions) row.append(actionChip(b.label, b.action, act));
		widget.querySelector(".ds-card-body")?.append(row);
	}
	out.append(widget);
	return out;
}
