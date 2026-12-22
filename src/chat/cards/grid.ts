// A grid part as DOM, in the terminal's voice: monospace rows of glyphs, as
// now playing's progress bar. The column heads (the weekdays by default)
// over the cells, then a row each, its label first; a cell its glyph (■
// on, □ missed, ▣ today, · off and to come) or its mark (W, L), each in a
// cell two characters wide so the columns stay true whatever width the
// font gives a glyph (chat.css), the labels as wide as the longest. One
// image, named by its words. Then the legend's line.

import { h, type Child } from "@whois/design-system/dom";
import { calendarWords, cellGlyph, cellOpacity, columnsOf, GLYPHS, labelWidth, type CalendarCell } from "@whois/chat-protocol/cards/calendar";
import type { GridPart } from "@whois/chat-protocol/parts/grid";

/** A cell's glyph or mark, in its state's colour (and its level's strength). */
export const cellSpan = (c: CalendarCell) => {
	const o = cellOpacity(c);
	return h("span", { class: `chat-cal__cell is-${c.state}`, ...(o !== undefined ? { style: `opacity:${o}` } : {}) }, cellGlyph(c));
};

export function gridPart(p: GridPart): Child[] {
	const grid = h(
		"div",
		{ class: "chat-cal", role: "img", "aria-label": calendarWords(p), style: `--cal-label:${labelWidth(p)}ch` },
		h("p", { class: "chat-cal__row" }, h("span", { class: "chat-cal__label" }), ...columnsOf(p).map((c) => h("span", { class: "chat-cal__cell is-head" }, c))),
		...p.rows.map((r) => h("p", { class: "chat-cal__row" }, h("span", { class: "chat-cal__label" }, r.label), ...r.cells.map(cellSpan))),
	);
	const legend = p.legend?.length
		? h("p", { class: "chat-cal__legend" }, ...p.legend.map((l) => h("span", { class: "chat-cal__key" }, h("span", { class: `chat-cal__cell is-${l.state}` }, GLYPHS[l.state]), l.label)))
		: null;
	return [grid, legend];
}
