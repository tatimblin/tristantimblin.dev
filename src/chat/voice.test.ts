import { describe, expect, test } from "bun:test";
import { pickerShortcut, placeholderAt, stageOf } from "./voice";

describe("the voice's stages", () => {
	test("tap, then emoji, then type at WORDS", () => {
		expect([0, 1, 2, 3, 9].map(stageOf)).toEqual(["tap", "emoji", "emoji", "type", "type"]);
	});
	test("the emoji stage points at the emoji keyboard, with this platform's shortcut", () => {
		expect(placeholderAt("emoji", "MacIntel")).toBe("😀⌨️  ⌃⌘␣");
		expect(placeholderAt("emoji", "Win32")).toBe("😀⌨️  ⊞ .");
		expect(placeholderAt("emoji", "Linux x86_64")).toBe("😀⌨️");
		expect(placeholderAt("type", "MacIntel")).toBe("");
		expect(pickerShortcut("iPhone")).toBe("");
	});
});
