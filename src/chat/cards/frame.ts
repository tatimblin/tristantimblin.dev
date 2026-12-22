// A frame as a card: its title in the header, then each part's elements in
// order, then its caption's lines. One source, so no wrappers: the parts
// sit in the card's body as the old kinds' elements did. A figure beside a
// chart, a grid or a body draws as the hero row (./figure.ts): a page rule,
// not a field.
//
// Sources mixed (the model's show, worker/src/core/offers.ts): each block
// (its consecutive parts of one source and label) is a <section> named,
// by aria-label, as its subhead says, "source · label", with the card's
// dashed rule between them.

import type { Frame } from "@whois/chat-protocol/parts/frame";
import type { Part } from "@whois/chat-protocol/parts";
import { h } from "@whois/design-system/dom";
import { caption, widgetCard } from "./card";
import { drawPart } from "./parts";

const draw = (ps: Part[]) => {
	const beside = ps.some((p) => p.type === "chart" || p.type === "grid" || p.type === "body");
	return ps.flatMap((p) => drawPart(p, beside));
};

export function frame(f: Frame): HTMLElement {
	const lines = [f.caption ?? []].flat().map((l) => caption(l));
	if (new Set(f.parts.map((p) => p.source)).size < 2) return widgetCard(f.title, ...draw(f.parts), ...lines);
	const blocks: Part[][] = [];
	for (const p of f.parts) {
		const last = blocks.at(-1);
		if (last && last[0]!.source === p.source && last[0]!.label === p.label) last.push(p);
		else blocks.push([p]);
	}
	const section = (ps: Part[]) => {
		const head = `${ps[0]!.source} · ${ps[0]!.label}`;
		// Named by its subhead, which says the label: the part doesn't again.
		return h("section", { class: "chat-section", "aria-label": head }, caption(head), ...draw(ps.map((p) => ({ ...p, label: undefined }) as Part)));
	};
	return widgetCard(f.title, ...blocks.map(section), ...lines);
}
