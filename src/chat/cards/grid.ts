// A grid part as DOM, in the terminal's voice: rows of squares, as now
// playing's progress bar. The column heads (the weekdays by default) over
// the cells, then a row each, its label first; a cell its state's square,
// drawn by chat.css (filled on, hollow missed, a dot off and to come), or
// its mark (W, L), each two characters wide, the labels as wide as the
// longest. One image, named by its words. Then the legend's line.

import { h, type Child } from "@whois/design-system/dom";
import { calendarWords, cellOpacity, columnsOf, labelWidth, type CalendarCell } from "@whois/chat-protocol/cards/calendar";
import type { GridPart } from "@whois/chat-protocol/parts/grid";

/** A cell: its mark (W, L), or its state's square, drawn (chat.css), as strong as its level. */
export const cellSpan = (c: CalendarCell) => {
	const o = cellOpacity(c);
	return h("span", { class: `chat-cal__cell is-${c.state}${c.mark ? " is-mark" : ""}`, ...(o !== undefined ? { style: `opacity:${o}` } : {}) }, c.mark ?? "");
};

export function gridPart(p: GridPart): Child[] {
	const grid = h(
		"div",
		{ class: "chat-cal", role: "img", "aria-label": calendarWords(p), style: `--cal-label:${labelWidth(p)}ch` },
		h("p", { class: "chat-cal__row" }, h("span", { class: "chat-cal__label" }), ...columnsOf(p).map((c) => h("span", { class: "chat-cal__cell is-head" }, c))),
		...p.rows.map((r) => h("p", { class: "chat-cal__row" }, h("span", { class: "chat-cal__label" }, r.label), ...r.cells.map(cellSpan))),
	);
	const legend = p.legend?.length
		? h("p", { class: "chat-cal__legend" }, ...p.legend.map((l) => h("span", { class: "chat-cal__key" }, cellSpan(l), l.label)))
		: null;
	return [grid, legend];
}
