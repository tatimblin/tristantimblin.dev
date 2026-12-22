// The body part as DOM: the homepage's muscle figure on the left, its body
// (public/hevy/base.webp) and over it a layer a lit muscle at its level's
// opacity. Not the layer images' baked-in Hevy blue, as the homepage has
// it: each layer is the accent, cut to the muscle by the layer image as a
// mask and blended in colour over the painted body (chat.css), so the
// muscles follow the theme (set_theme recolours them) and keep their
// shading. On the right "just finished · 35 min ago" when live, the
// headline Figure and the Stats in one row (./figure.ts's hero) and the
// legend (a label over its muscles, the hot one in the accent). Its line
// under both is a chart part. The figure is one image named by its lit
// groups; the base and the layers are decorative.

import { h, mono, type Child } from "@whois/design-system/dom";
import { figureLabel, liveLine, type BodyData } from "@whois/chat-protocol/cards/body";
import type { BodyPart } from "@whois/chat-protocol/parts/body";
import { GROUP_LAYERS, LAYERS, type Layer } from "@whois/domain/hevy-figure";
import { hero } from "./figure";

/** The figure images' own size. */
export const FIG_W = 640;
export const FIG_H = 699;

/** An image of the figure, at 320px and 640px: the box is at most 12em. */
export const figureImg = (name: string) => ({
	src: `/hevy/${name}-320.webp`,
	srcset: `/hevy/${name}-320.webp 320w, /hevy/${name}.webp 640w`,
	sizes: "192px",
	width: FIG_W,
	height: FIG_H,
	alt: "",
	loading: "lazy" as const,
	decoding: "async" as const,
});

/** A lit layer's style: its image as the mask (320px, 640px at 2x) and its level as the opacity. */
export const layerStyle = (layer: string, opacity: number) =>
	`--layer:image-set(url(/hevy/layer-${layer}-320.webp) 1x, url(/hevy/layer-${layer}.webp) 2x);opacity:${opacity}`;

/** Each lit layer and its opacity, in LAYERS order: a layer two groups
 *  light (traps: upper_back and traps) takes the brighter. */
export function figureLayers(groups: BodyData["groups"]): { layer: Layer; opacity: number }[] {
	const max = new Map<Layer, number>();
	for (const g of groups) for (const l of GROUP_LAYERS[g.group] ?? []) max.set(l, Math.max(max.get(l) ?? 0, g.level));
	return LAYERS.filter((l) => max.has(l)).map((layer) => ({ layer, opacity: max.get(layer)! }));
}

function legend(d: BodyPart): HTMLElement | null {
	if (!d.legend?.length) return null;
	return h(
		"dl",
		{ class: "chat-legend" },
		...d.legend.map((l) =>
			h("div", {}, mono({ as: "dt", tone: "tertiary" }, l.label), mono({ as: "dd", variant: "text", tone: l.hot ? "accent" : undefined }, l.value)),
		),
	);
}

export function bodyPart(d: BodyPart): Child[] {
	const fig = h(
		"div",
		{ class: "chat-figure", role: "img", "aria-label": figureLabel(d) },
		h("img", { ...figureImg("base"), class: "chat-figure__img chat-figure__base" }),
		...figureLayers(d.groups).map(({ layer, opacity }) => h("span", { class: "chat-figure__layer", style: layerStyle(layer, opacity) })),
	);
	const figures = d.stats?.map((s) => ({ label: s.label, value: s.display }));
	const side: Child[] = [
		d.live ? mono({ as: "p", variant: "text", tone: "accent" }, liveLine(d.live.endedMinutesAgo)) : null,
		hero(d.headline?.display, d.headline?.unit, undefined, figures),
		legend(d),
	];
	return [h("div", { class: "chat-body" }, fig, h("div", { class: "chat-body__side" }, ...side))];
}
