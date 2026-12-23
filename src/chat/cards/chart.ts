// A chart part as DOM. A row a series: its name and sub, its line on its
// own scale (./spark.ts), its gain in the accent over "from – to". Or, with
// `ends`, its one line the card's width, its two ends labelled under it.
// Or bars in the line's box (the bars mode), or one row of them stacked,
// its months labelled under it, over its key. chat.css lays it out.

import { h, mono, type Child } from "@whois/design-system/dom";
import { seriesWords } from "@whois/chat-protocol/cards/series";
import { monthYear } from "@whois/chat-protocol/format";
import type { ChartPart } from "@whois/chat-protocol/parts/chart";
import { area, bars, stacked } from "./spark";

const axis = (from: string, to: string) => h("p", { class: "chat-axis" }, mono({ variant: "text", tone: "tertiary" }, from), mono({ variant: "text", tone: "tertiary" }, to));

/** A stack's first and last months: "Jan 2026", "Dec 2026". */
export const stackEnds = (p: ChartPart): [string, string] => {
	const { points } = p.series[0]!;
	return [monthYear(points[0]!.x), monthYear(points.at(-1)!.x)];
};

export function chartPart(p: ChartPart): Child[] {
	if (p.stack) {
		const [from, to] = stackEnds(p);
		return [
			stacked(p.series, `by month, ${from} to ${to}`, axis(from, to)),
			h(
				"ul",
				{ class: "chat-key ds-list-bare" },
				...p.series.map((s, i) =>
					h("li", { class: "chat-key__row" }, h("span", { class: `chat-shade is-${i}`, "aria-hidden": "true" }), mono({ variant: "text", tone: "primary" }, s.label), s.sub ? mono({ variant: "value", tone: "primary" }, s.sub) : null),
				),
			),
		];
	}
	const draw = p.mode === "bars" ? bars : area;
	if (p.ends) {
		const [from, to] = p.ends;
		return [
			draw(p.series[0]!.points, `${from} to ${to}`),
			axis(from, to),
		];
	}
	return [
		h(
			"ul",
			{ class: "chat-lines ds-list-bare" },
			...p.series.map((s) =>
				h(
					"li",
					{ class: "chat-lines__row" },
					h("span", { class: "chat-lines__name" }, mono({ variant: "text", tone: "primary" }, s.label), s.sub ? mono({ variant: "text", tone: "secondary" }, s.sub) : null),
					draw(s.points, seriesWords(s)),
					s.gain
						? h("span", { class: "chat-lines__gain" }, mono({ variant: "value", tone: "accent" }, s.gain.display), mono({ variant: "text", tone: "secondary" }, `${s.gain.from} – ${s.gain.to}`))
						: null,
				),
			),
		),
	];
}
