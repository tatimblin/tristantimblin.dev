// series@1 as DOM: the headline Figure and the Stats in one row when it has
// them; then, as `line`, a row a series (its name and sub, its line on its
// own scale (./spark.ts), its gain in the accent over "from → to"); or, as
// `columns`, a column of squares a point, lit up to its value, out of the
// target, the day of the month under each; then the caption (the dates).
// chat.css lays it out.

import { h, mono, stats } from "@whois/design-system/dom";
import { columnHeight, series, seriesWords, type SeriesData } from "@whois/chat-protocol/cards/series";
import { caption, headline, renderer, widgetCard } from "./card";
import { spark } from "./spark";

/** The headline and stats in one row, or null with neither. */
export function hero(d: { headline?: { display: string; unit?: string }; stats?: { label: string; display: string }[] }): HTMLElement | null {
	if (!d.headline && !d.stats?.length) return null;
	return h(
		"div",
		{ class: "chat-hero" },
		d.headline ? headline(d.headline.display, d.headline.unit) : null,
		d.stats?.length ? stats(d.stats.map((s) => ({ label: s.label, value: s.display }))) : null,
	);
}

/** "19": a column's label, the day of the month of its point. */
export const columnLabel = (x: string) => String(Number(x.slice(8)));

function lines(d: SeriesData): HTMLElement {
	return h(
		"ul",
		{ class: "chat-lines ds-list-bare" },
		...d.series.map((s) =>
			h(
				"li",
				{ class: "chat-lines__row" },
				h("span", { class: "chat-lines__name" }, mono({ variant: "text", tone: "primary" }, s.label), s.sub ? mono({ variant: "text", tone: "secondary" }, s.sub) : null),
				spark(s.points, seriesWords(s, d)),
				s.gain
					? h("span", { class: "chat-lines__gain" }, mono({ variant: "value", tone: "accent" }, s.gain.display), mono({ variant: "text", tone: "secondary" }, `${s.gain.from} → ${s.gain.to}`))
					: null,
			),
		),
	);
}

function columns(d: SeriesData): HTMLElement {
	const s = d.series[0]!;
	const height = columnHeight(d);
	return h(
		"div",
		{ class: "chat-cols", role: "img", "aria-label": seriesWords(s, d) },
		...s.points.map((p) =>
			h(
				"span",
				{ class: "chat-cols__col" },
				...Array.from({ length: height }, (_, i) => h("span", { class: i < p.y ? "chat-cols__cell is-on" : "chat-cols__cell" })),
				mono({ variant: "text", tone: "tertiary", class: "chat-cols__label" }, columnLabel(p.x)),
			),
		),
	);
}

export const seriesCard = renderer(series, (d) => widgetCard(d.title, hero(d), d.mode === "columns" ? columns(d) : lines(d), caption(d.caption)));
