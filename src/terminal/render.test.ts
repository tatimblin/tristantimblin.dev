import { describe, expect, test } from "bun:test";
import { safeHref, toolLine, visible, widgetRows, widgetView, wrapText } from "./render";
import { parseEvent, type WidgetEvent } from "../../worker/src/core/events";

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
	expect(visible(toolLine({ name: "rides", args: { month: "2026-11" } }))).toBe("  ▸ rides(month: 2026-11)");
	expect(visible(toolLine({ name: "now_playing", args: {} }))).toBe("  ▸ now_playing()");
	expect(visible(toolLine({ name: "x", args: { n: 3, all: true } }))).toBe("  ▸ x(n: 3, all: true)");
});

test("widgetRows", () => {
	expect(widgetRows({ name: "music", title: "t", value: "v" })).toBe(4);
	expect(widgetRows({ name: "biking", title: "t", value: "v", items: [{ label: "a", value: "b" }] })).toBe(5);
});

describe("widgetView", () => {
	const box = { name: "biking", title: "t", value: "v" };
	const w = { type: "widget", id: "w1", kind: "box", v: 1, status: "ready", data: box, text: "t: v" } as const;
	test("a ready box draws its box", () => {
		expect(widgetView(w)).toEqual({ box });
	});
	test("nothing while it loads", () => {
		expect(widgetView({ ...w, status: "loading", data: undefined })).toBeNull();
	});
	test("an unknown kind, or data that doesn't fit, shows its text", () => {
		expect(widgetView({ ...w, kind: "sparkline" })).toEqual({ text: "t: v", dim: false });
		expect(widgetView({ ...w, v: 2 })).toEqual({ text: "t: v", dim: false });
		expect(widgetView({ ...w, data: { title: "t" } })).toEqual({ text: "t: v", dim: false });
	});
	test("an error shows its text, dimmed", () => {
		expect(widgetView({ ...w, status: "error", text: "no rides" })).toEqual({ text: "no rides", dim: true });
	});
	test("a stat draws as the box: its unit after the value, its name the class", () => {
		const data = { name: "biking", title: "bay wheels · lifetime", value: "552.3", unit: "mi", caption: "c", items: [{ label: "rides", value: "125" }] };
		expect(widgetView({ ...w, kind: "stat", data, text: "x" })).toEqual({
			box: { name: "biking", title: "bay wheels · lifetime", value: "552.3 mi", caption: "c", items: [{ label: "rides", value: "125" }], href: undefined },
		});
		// No name: the kind is the class.
		const song = { title: "spotify · now playing", value: "New Slang", href: "https://open.spotify.com/track/x" };
		expect(widgetView({ ...w, kind: "stat", data: song, text: "x" })).toMatchObject({ box: { name: "stat", value: "New Slang", href: song.href } });
	});
	test("a list draws as the box: no headline, its rows as the short list", () => {
		const data = { name: "biking", title: "last 7 days", items: [{ label: "Dec 9", value: "1.2 mi", detail: "2 rides" }, { label: "Dec 10" }], caption: "1.2 mi in all" };
		expect(widgetView({ ...w, kind: "list", data, text: "x" })).toEqual({
			box: { name: "biking", title: "last 7 days", caption: "1.2 mi in all", items: [{ label: "Dec 9", value: "1.2 mi 2 rides" }, { label: "Dec 10", value: "" }] },
		});
	});
	test("a kind the page doesn't know, from a newer server, still says its text", () => {
		const e = parseEvent({ type: "widget", id: "w9", kind: "sparkline", v: 1, status: "ready", data: { values: [1, 2, 3] }, text: "rides a day: 1, 2, 3" });
		expect(e).not.toBeNull();
		expect(widgetView(e as WidgetEvent)).toEqual({ text: "rides a day: 1, 2, 3", dim: false });
		expect(widgetView({ ...w, kind: "stat", v: 2, text: "a stat v2" })).toEqual({ text: "a stat v2", dim: false });
		expect(widgetView({ ...w, kind: "list", data: { title: "no items" }, text: "a bad list" })).toEqual({ text: "a bad list", dim: false });
	});
});

test("safeHref", () => {
	expect(safeHref("https://open.spotify.com/track/x")).toBe("https://open.spotify.com/track/x");
	expect(safeHref("javascript:alert(1)")).toBeUndefined();
	expect(safeHref("/relative")).toBeUndefined();
	expect(safeHref(undefined)).toBeUndefined();
});
