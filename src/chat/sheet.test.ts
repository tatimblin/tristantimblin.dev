import { describe, expect, test } from "bun:test";
import { articlePath, articleSlug, intoTray, isChat, isTray, isWriting, sheetMove } from "./sheet";

const at = (pathname: string) => ({ pathname });

describe("the sheet's paths", () => {
	test("a quote's sheet: the post's page, the line as ?q=, the section as the hash", () => {
		expect(articlePath({ slug: "subhumans", anchor: "how-its-built", text: "It runs as a “hooks” module & more." })).toBe(
			"/txt/subhumans/?q=It%20runs%20as%20a%20%E2%80%9Chooks%E2%80%9D%20module%20%26%20more.#how-its-built",
		);
		expect(articlePath({ slug: "subhumans" })).toBe("/txt/subhumans/");
		// Not a slug, not a section: no path, or no hash.
		expect(articlePath({ slug: "../etc", text: "x" })).toBeNull();
		expect(articlePath({ slug: "a", anchor: "x y" })).toBe("/txt/a/");
	});
	test("which page is which", () => {
		expect(articleSlug("/txt/subhumans/")).toBe("subhumans");
		expect(articleSlug("/txt/")).toBeNull();
		expect(articleSlug("/txt/tag/ai/")).toBeNull();
		expect(articleSlug("/chat/subhumans/")).toBeNull();
		expect(isChat("/")).toBe(true);
		expect(isChat("/chat/")).toBe(false);
		expect(isChat("/2026/")).toBe(false);
		expect(isChat("/txt/subhumans/")).toBe(false);
		expect(isWriting("/txt/")).toBe(true);
		expect(isTray("/txt/")).toBe(true);
		expect(isTray("/txt/subhumans/")).toBe(true);
		expect(isTray("/about/")).toBe(true);
		expect(isTray("/txt/tag/ai/")).toBe(false);
		expect(isTray("/")).toBe(false);
		expect(isTray("/demo/sutro/")).toBe(false);
	});
	test("the moves, by their two ends and whether the tray is open", () => {
		expect(sheetMove(at("/"), at("/txt/subhumans/"), false)).toBe("up");
		expect(sheetMove(at("/txt/subhumans/"), at("/"), true)).toBe("down");
		// A /txt page loaded directly isn't the tray: off to the chat, a plain swap.
		expect(sheetMove(at("/txt/subhumans/"), at("/"), false)).toBeNull();
		expect(sheetMove(at("/2026/"), at("/txt/subhumans/"), false)).toBeNull();
		expect(sheetMove(at("/txt/subhumans/"), at("/txt/tag/ai/"), true)).toBeNull();
		// The tray up over the chat, and back down to it.
		expect(sheetMove(at("/"), at("/txt/"), false)).toBe("up");
		expect(sheetMove(at("/txt/"), at("/"), true)).toBe("down");
		// Inside the open tray: a post picked from the index is a plain swap.
		expect(sheetMove(at("/txt/"), at("/txt/subhumans/"), true)).toBeNull();
	});
	test("into the tray: up from the chat, or on from a page already in it", () => {
		expect(intoTray(at("/"), at("/txt/subhumans/"), false)).toBe(true);
		expect(intoTray(at("/txt/"), at("/txt/subhumans/"), true)).toBe(true);
		expect(intoTray(at("/txt/"), at("/txt/subhumans/"), false)).toBe(false);
		expect(intoTray(at("/txt/subhumans/"), at("/txt/tag/ai/"), true)).toBe(false);
		expect(intoTray(at("/"), at("/about/"), false)).toBe(true);
		expect(intoTray(at("/txt/"), at("/about/"), false)).toBe(false);
	});
});
