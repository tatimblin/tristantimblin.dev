// The widget kinds the page draws, by `kind@v`: one render function per kind,
// each in its own module, taking the data its kind's schema has read and
// returning its card, built from the design system's components (./card.ts).
// A kind missing here, or data that doesn't fit, shows the widget's `text`
// instead (protocol v2's fallback).

import { widgetData, type WidgetEvent } from "../../../worker/src/core/events";
import type { ListData } from "../../../worker/src/widgets/list";
import type { QuoteLineData } from "../../../worker/src/widgets/quote";
import type { StatData } from "../../../worker/src/widgets/stat";
import { el } from "../dom";
import { renderList } from "./list";
import { renderQuoteLine } from "./quote";
import { renderSkeleton, SKELETON_KINDS } from "./skeleton";
import { renderStat } from "./stat";

/** A kind's renderer: its data and the widget's text. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Render = (data: any, text?: string) => HTMLElement;

export const RENDERERS: ReadonlyMap<string, Render> = new Map<string, Render>([
	["stat@1", (d: StatData) => renderStat(d)],
	["list@1", (d: ListData) => renderList(d)],
	["quote@2", (d: QuoteLineData) => renderQuoteLine(d)],
	// Kinds whose cards aren't designed yet: their data, dumped (./skeleton.ts).
	...SKELETON_KINDS.map((key): [string, Render] => [key, (d, text) => renderSkeleton(key, d, text)]),
]);

/** A widget event as DOM: its kind's card, or its plain text (an error's
 *  dimmed). */
export function renderWidget(w: WidgetEvent): HTMLElement {
	const render = w.status === "ready" ? RENDERERS.get(`${w.kind}@${w.v}`) : undefined;
	const data = render ? widgetData(w) : null;
	if (!render || data === null) return el("p", w.status === "error" ? "chat-text chat-dim" : "chat-text", w.text);
	const out = el("div", "chat-slot");
	out.append(render(data, w.text));
	return out;
}
