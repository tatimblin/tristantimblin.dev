import { describe, expect, test } from "bun:test";
import { safeHref, toolLine, visible, widgetRows, wrapText } from "./render";

describe("wrapText", () => {
	test("wraps on words and indents", () => {
		expect(wrapText("the quick brown fox jumps over the lazy dog", 20)).toEqual([
			"  the quick brown",
			"  fox jumps over",
			"  the lazy dog",
		]);
	});
	test("lines never pass the width", () => {
		const text = "I've ridden 1,727.6 miles on Bay Wheels bikes over 1,133 rides. In the last week I rode 12.3 miles.";
		for (const cols of [24, 40, 80]) for (const l of wrapText(text, cols)) expect(visible(l).length).toBeLessThan(cols);
	});
	test("splits a word longer than a line", () => {
		expect(wrapText("a " + "x".repeat(30), 20)).toEqual(["  a", "  xxxxxxxxxxxxxxxxx", "  xxxxxxxxxxxxx"]);
	});
	test("escape codes don't count", () => {
		expect(wrapText("\x1b[2mdim\x1b[0m word", 14)).toEqual(["  \x1b[2mdim\x1b[0m word"]);
	});
});

test("toolLine", () => {
	expect(visible(toolLine({ type: "tool", name: "rides", args: { month: "2026-11" } }))).toBe("  ▸ rides(month: 2026-11)");
	expect(visible(toolLine({ type: "tool", name: "now_playing", args: {} }))).toBe("  ▸ now_playing()");
});

test("widgetRows", () => {
	expect(widgetRows({ type: "widget", widget: "music", title: "t", value: "v" })).toBe(4);
	expect(widgetRows({ type: "widget", widget: "biking", title: "t", value: "v", items: [{ label: "a", value: "b" }] })).toBe(5);
});

test("safeHref", () => {
	expect(safeHref("https://open.spotify.com/track/x")).toBe("https://open.spotify.com/track/x");
	expect(safeHref("javascript:alert(1)")).toBeUndefined();
	expect(safeHref("/relative")).toBeUndefined();
	expect(safeHref(undefined)).toBeUndefined();
});
