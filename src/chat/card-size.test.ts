import { expect, test } from "bun:test";
import type { WidgetEvent } from "@whois/chat-protocol/events";
import { cardHeight } from "./card-size";

const widget = (kind: string, v: number, data: unknown) => ({ type: "widget", id: "w1", kind, v, status: "ready", data, text: "t" }) as WidgetEvent;

test("a card's height, from its parts: a figure with stats, as the phone draws it (108 px)", () => {
	const figure = { type: "figure", display: "40", unit: "mi", stats: [{ label: "rides", value: "12" }] };
	expect(cardHeight(widget("card", 1, { title: "bay wheels", parts: [figure] }), 359)).toBe(108);
});

test("rows that wrap are taller than rows that don't", () => {
	const short = { type: "rows", rows: [{ title: "a" }, { title: "b" }] };
	const long = { type: "rows", rows: [{ title: "a", line: "x".repeat(120) }, { title: "b", line: "y".repeat(120) }] };
	expect(cardHeight(widget("card", 1, { parts: [long] }), 359)).toBeGreaterThan(cardHeight(widget("card", 1, { parts: [short] }), 359));
});

test("rows with pictures: by their count and shape, a lone one large", () => {
	const rows = (n: number, ratio: number) => ({ type: "rows", form: "images", rows: Array.from({ length: n }, () => ({ title: "a", media: { src: "x", ratio } })) });
	const height = (parts: unknown[]) => cardHeight(widget("card", 1, { parts }), 359) - 54;
	expect(height([rows(3, 1)])).toBe(3 * 36 + 2 * 9);
	expect(height([rows(3, 2 / 3)])).toBe(3 * 54 + 2 * 9);
	expect(height([rows(1, 1)])).toBe(144);
	expect(height([rows(1, 2 / 3)])).toBe(216);
	// An empty slot takes a picture's room.
	expect(height([{ ...rows(1, 1), rows: [{ title: "a" }, { title: "b", media: { src: "x", ratio: 1 } }] }])).toBe(2 * 36 + 9);
});

test("a chart, a grid, a body and a track under the title, as the phone draws them", () => {
	const height = (...parts: unknown[]) => cardHeight(widget("card", 1, { parts }), 359) - 54;
	const lift = { label: "squat", sub: "barbell", gain: {} };
	expect(height({ type: "chart", series: [lift, lift, lift] })).toBe(126);
	// The figures follow a grid's legend with no gap.
	expect(height({ type: "grid", rows: [{}, {}, {}, {}], legend: [{}] }, { type: "figure", stats: [{}, {}] })).toBe(144);
	expect(height({ type: "body", groups: [] })).toBe(157);
	expect(height({ type: "track", track: "New Slang" })).toBe(45);
});

test("the caption's last line is the foot's when it fits there, else a line in the card", () => {
	const height = (caption: string) => cardHeight(widget("card", 1, { parts: [{ type: "figure", display: "3" }], caption }), 359);
	expect(height("Nov 18 – Dec 17")).toBe(90);
	expect(height("my listening history starts Mar 2, 2026")).toBe(126);
});

test("data of any shape gives a height, never a throw", () => {
	for (const data of [null, undefined, 3, "x", [], { parts: "no" }, { parts: [null, 1, { type: "rows", rows: "no" }, { type: "chart" }, { type: "rows", rows: [{ media: 1 }] }, { type: "rows", rows: [{ media: { ratio: "x" } }, null] }] }, { items: {} }])
		for (const [kind, v] of [["card", 1], ["theme", 2], ["topics", 1]] as const) expect(cardHeight(widget(kind, v, data), 0)).toBeGreaterThan(0);
});
