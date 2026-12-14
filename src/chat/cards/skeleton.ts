// The skeleton card: how every kind in CARDS without a styled renderer
// (STYLED, ./index.ts) is drawn, so a new kind is on the page before its
// design is. A plain DS Card labelled with its kind@v and title, its data
// as a readable dump (nested <dl>s, lists as <ol>s), and the widget's text
// as a visually hidden description. No charts, no art direction; only the
// media a kind declares (`media` on its card: film@1's poster) is drawn as
// an image on top, since that is the card's point.

import type { DefinedCard } from "@whois/chat-protocol/cards";
import { h, mono, visuallyHidden, type Child } from "@whois/design-system/dom";
import { safeHref } from "../format";
import { widgetCard } from "./card";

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

/** The media's width; its height follows from the kind's ratio, so the
 *  card's height is known before the image loads. */
const MEDIA_WIDTH = 128;

/** The kind's media as an <img>, when the data has an https one there,
 *  named by its `alt` field (film@1's film), else by the card's label. */
function media(card: DefinedCard, data: Record<string, unknown>, label: string): HTMLElement | null {
	const src = card.media && data[card.media.field];
	const href = typeof src === "string" ? safeHref(src) : undefined;
	if (!href || !card.media) return null;
	const named = card.media.alt && data[card.media.alt];
	const alt = typeof named === "string" && named ? named : label;
	const height = Math.round(MEDIA_WIDTH / card.media.ratio);
	return h("img", { class: "chat-skeleton-poster", src: href, alt, loading: "lazy", decoding: "async", width: MEDIA_WIDTH, height, style: `aspect-ratio: ${MEDIA_WIDTH} / ${height}` });
}

/** A kind's data as a skeleton card: its `kind@v` over its fields. */
export function renderSkeleton(card: DefinedCard, data: unknown, text?: string): HTMLElement {
	const { title, ...rest } = data as Record<string, unknown>;
	const label = typeof title === "string" && title ? title : card.key;
	const desc = text ? visuallyHidden({ id: `chat-skeleton-desc-${++described}` }, text) : null;
	const root = widgetCard(label, media(card, rest, label), mono({ as: "p", variant: "caps", tone: "tertiary" }, card.key), dump(rest), desc);
	root.classList.add("chat-skeleton");
	if (desc) root.setAttribute("aria-describedby", desc.id);
	return root;
}
