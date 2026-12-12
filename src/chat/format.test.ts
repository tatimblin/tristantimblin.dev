import { describe, expect, test } from "bun:test";
import { history, safeHref, toolLine, typingChunks } from "./format";

test("toolLine", () => {
	expect(toolLine({ name: "rides", args: { view: "by_day" } })).toBe("▸ rides(view: by_day)");
	expect(toolLine({ name: "now_playing", args: {} })).toBe("▸ now_playing()");
	expect(toolLine({ name: "x", args: { n: 3, all: true } })).toBe("▸ x(n: 3, all: true)");
});

test("safeHref", () => {
	expect(safeHref("https://open.spotify.com/track/x")).toBe("https://open.spotify.com/track/x");
	expect(safeHref("javascript:alert(1)")).toBeUndefined();
	expect(safeHref("http://example.com")).toBeUndefined();
	expect(safeHref("/relative")).toBeUndefined();
	expect(safeHref(undefined)).toBeUndefined();
});

test("typingChunks keep every character, words and spaces apart", () => {
	const text = "I rode  4 mi.\nThen more ";
	expect(typingChunks(text)).toEqual(["I", " ", "rode", "  ", "4", " ", "mi.", "\n", "Then", " ", "more", " "]);
	expect(typingChunks(text).join("")).toBe(text);
	expect(typingChunks("")).toEqual([]);
});

describe("history", () => {
	test("↑ walks back, ↓ forward to what was being typed", () => {
		const h = history();
		h.push("one");
		h.push("two");
		expect(h.up("draft")).toBe("two");
		expect(h.up("two")).toBe("one");
		expect(h.up("one")).toBeNull();
		expect(h.down()).toBe("two");
		expect(h.down()).toBe("draft");
		expect(h.down()).toBeNull();
	});
	test("empty, repeats and the cap", () => {
		const h = history(2);
		expect(h.up("")).toBeNull();
		h.push("a");
		h.push("a");
		h.push("b");
		h.push("c");
		expect(h.up("")).toBe("c");
		expect(h.up("")).toBe("b");
		expect(h.up("")).toBeNull();
	});
});
