// A heading event as DOM: large text in the heading face, its runs with an
// action as phrases with a dotted underline (a <button> that asks, or a link
// that opens). Text only, never HTML.

import type { HeadingEvent } from "../../worker/src/core/events";
import { actionControl, el, type Act } from "./dom";

export function renderHeading(h: HeadingEvent, act: Act): HTMLElement {
	const head = el("h2", "th");
	for (const run of h.runs) {
		if (run.action) head.append(actionControl(run.text, run.action, act, "th-link"));
		else head.append(run.text);
	}
	return head;
}
