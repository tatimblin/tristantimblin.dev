import { describe, expect, test } from "bun:test";
import { history, safeHref, sentences, toolLine, typingChunks } from "./format";

test("toolLine", () => {
	expect(toolLine({ name: "rides", args: { verb: "stats", by: "day" } })).toBe("▸ rides(verb: stats, by: day)");
	expect(toolLine({ name: "now_playing", args: {} })).toBe("▸ now_playing()");
	expect(toolLine({ name: "x", args: { n: 3, all: true } })).toBe("▸ x(n: 3, all: true)");
});

test("sentences: each part ends as one, so a widget's words don't run into the prose", () => {
	expect(sentences(["bay wheels · lifetime: 41.5 mi. rides: 12", "I rode 40 miles this year."])).toBe(
		"bay wheels · lifetime: 41.5 mi. rides: 12. I rode 40 miles this year.",
	);
	expect(sentences(["Really?", "Yes!", "Well…", '"Quoted."', "(the answer broke off)"])).toBe('Really? Yes! Well… "Quoted." (the answer broke off).');
	expect(sentences([])).toBe("");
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
