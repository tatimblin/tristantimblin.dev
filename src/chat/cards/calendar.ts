// calendar@1 as DOM, in the terminal's voice: monospace rows of glyphs, as
// now playing's progress bar. The column heads (the weekdays by default)
// over the cells, then a row each, its label first; a cell its glyph (■
// on, □ missed, ▣ today, · off and to come) or its mark (W, L), each in a
// cell two characters wide so the columns stay true whatever width the
// font gives a glyph (chat.css), the labels as wide as the longest. One
// image, named by its words. Then the legend's line, the Stats and the
// caption (the dates).

import { h } from "@whois/design-system/dom";
import { calendar, calendarWords, cellGlyph, cellOpacity, columnsOf, GLYPHS, labelWidth, type CalendarCell, type CalendarData } from "@whois/chat-protocol/cards/calendar";
import { caption, renderer, widgetCard } from "./card";
import { hero } from "./series";

/** A cell's glyph or mark, in its state's colour (and its level's strength). */
export const cellSpan = (c: CalendarCell) => {
	const o = cellOpacity(c);
	return h("span", { class: `chat-cal__cell is-${c.state}`, ...(o !== undefined ? { style: `opacity:${o}` } : {}) }, cellGlyph(c));
};

export function drawCalendar(d: CalendarData): HTMLElement {
	const grid = h(
		"div",
		{ class: "chat-cal", role: "img", "aria-label": calendarWords(d), style: `--cal-label:${labelWidth(d)}ch` },
		h("p", { class: "chat-cal__row" }, h("span", { class: "chat-cal__label" }), ...columnsOf(d).map((c) => h("span", { class: "chat-cal__cell is-head" }, c))),
		...d.rows.map((r) => h("p", { class: "chat-cal__row" }, h("span", { class: "chat-cal__label" }, r.label), ...r.cells.map(cellSpan))),
	);
	const legend = d.legend?.length
		? h("p", { class: "chat-cal__legend" }, ...d.legend.map((l) => h("span", { class: "chat-cal__key" }, h("span", { class: `chat-cal__cell is-${l.state}` }, GLYPHS[l.state]), l.label)))
		: null;
	return widgetCard(d.title, grid, legend, hero({ stats: d.stats }), caption(d.caption));
}

export const calendarCard = renderer(calendar, (d) => drawCalendar(d));
