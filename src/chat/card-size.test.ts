import { expect, test } from "bun:test";
import type { WidgetEvent } from "@whois/chat-protocol/events";
import { cardHeight } from "./card-size";

const widget = (kind: string, v: number, data: unknown) => ({ type: "widget", id: "w1", kind, v, status: "ready", data, text: "t" }) as WidgetEvent;

test("a card's height, from its parts: a figure with stats, as the phone draws it (137 px)", () => {
	const figure = { type: "figure", display: "40", unit: "mi", stats: [{ label: "rides", value: "12" }] };
	expect(cardHeight(widget("card", 1, { title: "bay wheels", parts: [figure] }), 359)).toBe(137);
});

test("rows that wrap are taller than rows that don't", () => {
	const short = { type: "rows", rows: [{ title: "a" }, { title: "b" }] };
	const long = { type: "rows", rows: [{ title: "a", line: "x".repeat(120) }, { title: "b", line: "y".repeat(120) }] };
	expect(cardHeight(widget("card", 1, { parts: [long] }), 359)).toBeGreaterThan(cardHeight(widget("card", 1, { parts: [short] }), 359));
});

test("data of any shape gives a height, never a throw", () => {
	for (const data of [null, undefined, 3, "x", [], { parts: "no" }, { parts: [null, 1, { type: "rows", rows: "no" }, { type: "chart" }] }, { items: {} }])
		for (const [kind, v] of [["card", 1], ["theme", 2], ["topics", 1]] as const) expect(cardHeight(widget(kind, v, data), 0)).toBeGreaterThan(0);
});
