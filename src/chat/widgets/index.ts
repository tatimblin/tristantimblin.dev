// The widget kinds the page draws, by `kind@v`: one render function per kind,
// each in its own module, taking the data its kind's schema has read. A kind
// missing here, or data that doesn't fit, shows the widget's `text` instead
// (protocol v2's fallback). Item 9 swaps these renderers for DS components;
// this map is the seam.

import { widgetData, type WidgetEvent } from "../../../worker/src/core/events";
import type { BoxData } from "../../../worker/src/widgets/box";
import type { ListData } from "../../../worker/src/widgets/list";
import type { StatData } from "../../../worker/src/widgets/stat";
import { actionControl, el, type Act } from "../dom";
import { renderBox } from "./box";
import { renderList } from "./list";
import { renderStat } from "./stat";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Render = (data: any) => HTMLElement;

export const RENDERERS: ReadonlyMap<string, Render> = new Map<string, Render>([
	["box@1", (d: BoxData) => renderBox(d)],
	["stat@1", (d: StatData) => renderStat(d)],
	["list@1", (d: ListData) => renderList(d)],
]);

/** A widget event as DOM: its kind's box (with its buttons, if any), or its
 *  plain text (an error's dimmed), or an empty, hidden placeholder while it
 *  loads, so the ready version lands in the same place. */
export function renderWidget(w: WidgetEvent, act: Act): HTMLElement {
	if (w.status === "loading") {
		const slot = el("div", "tw tw-loading");
		slot.hidden = true;
		return slot;
	}
	const render = w.status === "ready" ? RENDERERS.get(`${w.kind}@${w.v}`) : undefined;
	const data = render ? widgetData(w) : null;
	let out: HTMLElement;
	if (render && data !== null) {
		out = el("div", "tw");
		const box = render(data);
		if (w.actions?.length) {
			const row = el("div", "tw-actions");
			for (const b of w.actions) row.append(actionControl(b.label, b.action, act, "tw-action"));
			box.append(row);
		}
		out.append(box);
	} else out = el("p", w.status === "error" ? "chat-text chat-dim" : "chat-text", w.text);
	return out;
}
