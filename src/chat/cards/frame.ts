// A frame as a card: its title in the header, then each part's elements in
// order, then its caption's lines. One source, so no wrappers: the parts
// sit in the card's body as the old kinds' elements did.
//
// Sources mixed (the model's show, worker/src/core/offers.ts): each block
// (its consecutive parts of one source and label) is a <section> named,
// by aria-label, as its subhead says, "source · label", with the card's
// dashed rule between them.

import type { Frame } from "@whois/chat-protocol/parts/frame";
import type { Part } from "@whois/chat-protocol/parts";
import { h } from "@whois/design-system/dom";
import { windowWords } from "@whois/chat-protocol/cards/tally";
import { FOOT_MAX } from "../format";
import { caption, titled, widgetCard } from "./card";
import { drawPart } from "./parts";

const draw = (ps: Part[]) => ps.flatMap(drawPart);

/** The line for the bottom rule, and the frame without it: the caption's
 *  last, or with none the one window a figure states. The catalogue's twin
 *  reads it too. */
export function footed(f: Frame): { parts: Part[]; lines: string[]; foot?: string } {
	const lines = [f.caption ?? []].flat();
	const last = lines.at(-1);
	if (last) return last.length > FOOT_MAX ? { parts: f.parts, lines } : { parts: f.parts, lines: lines.slice(0, -1), foot: last };
	const dated = f.parts.flatMap((p) => (p.type === "figure" && p.window ? [p] : []));
	const p = dated[0];
	const foot = p?.window && windowWords(p.metric, { window: p.window, exact: !!p.exact });
	if (dated.length !== 1 || !foot || foot.length > FOOT_MAX) return { parts: f.parts, lines };
	return { parts: f.parts.map((x) => (x === p ? { ...p, window: undefined } : x)), lines, foot };
}

export function frame(f: Frame): HTMLElement {
	const { parts, lines, foot } = footed(f);
	const said = lines.map((l) => caption(l));
	if (new Set(parts.map((p) => p.source)).size < 2) return widgetCard(f.title, [...draw(parts), ...said], foot);
	const section = (ps: Part[]) => {
		const head = `${ps[0]!.source} · ${ps[0]!.label}`;
		// Named by its subhead, which says the label: the part doesn't again.
		return h("section", { class: "chat-section", "aria-label": head }, h("p", { class: "chat-section__head" }, h("span", {}, ...titled(head))), ...draw(ps.map((p) => ({ ...p, label: undefined }) as Part)));
	};
	const blocks: Part[][] = [];
	for (const p of parts) {
		const last = blocks.at(-1);
		if (last && last[0]!.source === p.source && last[0]!.label === p.label) last.push(p);
		else blocks.push([p]);
	}
	return widgetCard(f.title, [...blocks.map(section), ...said], foot);
}
