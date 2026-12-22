// A chart part as DOM. A row a series: its name and sub, its line on its
// own scale (./spark.ts), its gain in the accent over "from → to". Or, with
// `ends`, its one line the card's width, its two ends labelled under it.
// In the bars mode each line is bars, in the same box. chat.css lays it out.

import { h, mono, type Child } from "@whois/design-system/dom";
import { seriesWords } from "@whois/chat-protocol/cards/series";
import type { ChartPart } from "@whois/chat-protocol/parts/chart";
import { bars, spark } from "./spark";

export function chartPart(p: ChartPart): Child[] {
	const draw = p.mode === "bars" ? bars : spark;
	if (p.ends) {
		const [from, to] = p.ends;
		return [
			draw(p.series[0]!.points, `${from} to ${to}`, "chat-spark chat-spark--wide"),
			h("p", { class: "chat-axis" }, mono({ variant: "text", tone: "tertiary" }, from), mono({ variant: "text", tone: "tertiary" }, to)),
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
						? h("span", { class: "chat-lines__gain" }, mono({ variant: "value", tone: "accent" }, s.gain.display), mono({ variant: "text", tone: "secondary" }, `${s.gain.from} → ${s.gain.to}`))
						: null,
				),
			),
		),
	];
}
