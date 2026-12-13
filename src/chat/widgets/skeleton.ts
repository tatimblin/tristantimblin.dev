// The skeleton card: one renderer for every kind whose real card isn't
// built yet (tally@1, …). A plain DS Card labelled with its kind@v and
// title, its data as a readable dump (nested <dl>s, lists as <ol>s), and
// the widget's text as a visually hidden description. A placeholder, so
// the data a kind will need can be seen in the transcript before its
// design is: no charts, no art direction. Replace a kind's entry in
// RENDERERS (./index.ts) with its own renderer when its card is designed.

import { h, mono, visuallyHidden, type Child } from "@whois/design-system/dom";
import { widgetCard } from "./card";

/** The kinds drawn as skeletons, by kind@v. */
export const SKELETON_KINDS = ["tally@1"] as const;

let described = 0;

/** A value as DOM: an object as a <dl> of its fields, an array as an <ol>,
 *  anything else as its text. */
function dump(v: unknown): Child {
	if (Array.isArray(v)) return h("ol", { class: "chat-skeleton-list" }, ...v.map((x) => h("li", {}, dump(x))));
	if (v && typeof v === "object") {
		const rows = Object.entries(v as Record<string, unknown>).flatMap(([k, x]) => [h("dt", {}, k), h("dd", {}, dump(x))]);
		return h("dl", { class: "chat-skeleton-data" }, ...rows);
	}
	return String(v);
}

/** A kind's data as a skeleton card: `key` ("tally@1") over its fields. */
export function renderSkeleton(key: string, data: Record<string, unknown>, text?: string): HTMLElement {
	const { title, ...rest } = data;
	const label = typeof title === "string" && title ? title : key;
	const desc = text ? visuallyHidden({ id: `chat-skeleton-desc-${++described}` }, text) : null;
	const card = widgetCard(label, mono({ as: "p", variant: "caps", tone: "tertiary" }, key), dump(rest), desc);
	card.classList.add("chat-skeleton");
	card.dataset.kind = key;
	if (typeof rest.name === "string") card.dataset.name = rest.name;
	if (desc) card.setAttribute("aria-describedby", desc.id);
	return card;
}
