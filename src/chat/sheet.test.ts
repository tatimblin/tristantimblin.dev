import { describe, expect, test } from "bun:test";
import { articlePath, articleSlug, isChat, isTray, isWriting, sheetMove } from "./sheet";

const at = (pathname: string) => ({ pathname });

describe("the sheet's paths", () => {
	test("a quote's sheet: the post's chat page, the line as ?q=, the section as the hash", () => {
		expect(articlePath({ slug: "subhumans", anchor: "how-its-built", text: "It runs as a “hooks” module & more." })).toBe(
			"/chat/subhumans/?q=It%20runs%20as%20a%20%E2%80%9Chooks%E2%80%9D%20module%20%26%20more.#how-its-built",
		);
		expect(articlePath({ slug: "subhumans" })).toBe("/chat/subhumans/");
		// Not a slug, not a section: no path, or no hash.
		expect(articlePath({ slug: "../etc", text: "x" })).toBeNull();
		expect(articlePath({ slug: "a", anchor: "x y" })).toBe("/chat/a/");
		// The tray's index isn't a post.
		expect(articlePath({ slug: "writing" })).toBeNull();
	});
	test("which page is which", () => {
		expect(articleSlug("/chat/subhumans/")).toBe("subhumans");
		expect(articleSlug("/chat/")).toBeNull();
		expect(articleSlug("/txt/subhumans/")).toBeNull();
		expect(isChat("/")).toBe(true);
		expect(isChat("/chat/")).toBe(false);
		expect(isChat("/2026/")).toBe(false);
		expect(isChat("/chat/subhumans/")).toBe(false);
		expect(isWriting("/chat/writing/")).toBe(true);
		expect(articleSlug("/chat/writing/")).toBeNull();
		expect(isTray("/chat/writing/")).toBe(true);
		expect(isTray("/chat/subhumans/")).toBe(true);
		expect(isTray("/")).toBe(false);
		expect(isTray("/txt/")).toBe(false);
	});
	test("the moves, by their two ends alone", () => {
		expect(sheetMove(at("/"), at("/chat/subhumans/"))).toBe("up");
		expect(sheetMove(at("/chat/subhumans/"), at("/"))).toBe("down");
		expect(sheetMove(at("/2026/"), at("/chat/subhumans/"))).toBeNull();
		expect(sheetMove(at("/chat/subhumans/"), at("/txt/subhumans/"))).toBeNull();
		expect(sheetMove(at("/"), at("/txt/subhumans/"))).toBeNull();
		// The tray up over the chat, and back down to it.
		expect(sheetMove(at("/"), at("/chat/writing/"))).toBe("up");
		expect(sheetMove(at("/chat/writing/"), at("/"))).toBe("down");
		// Inside the open tray: a post picked from the index is a plain swap.
		expect(sheetMove(at("/chat/writing/"), at("/chat/subhumans/"))).toBeNull();
		expect(sheetMove(at("/chat/writing/"), at("/txt/"))).toBeNull();
	});
});
