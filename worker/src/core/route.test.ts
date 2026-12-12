import { describe, expect, test } from "bun:test";
import { keywordRoute, parseMonth } from "./route";

const TODAY = "2026-12-12";

describe("parseMonth", () => {
	test("a bare month is its latest one that has begun", () => {
		expect(parseMonth("how much did you ride in november?", TODAY)).toBe("2026-11");
		expect(parseMonth("what about december", TODAY)).toBe("2026-12");
		expect(parseMonth("rides in march", "2026-02-01")).toBe("2025-03");
	});
	test("a year wins", () => expect(parseMonth("rides in nov 2025", TODAY)).toBe("2025-11"));
	test("abbreviations", () => {
		expect(parseMonth("miles in sept", TODAY)).toBe("2026-09");
		expect(parseMonth("miles in Sep 2026", TODAY)).toBe("2026-09");
	});
	test("this and last month", () => {
		expect(parseMonth("this month", TODAY)).toBe("2026-12");
		expect(parseMonth("last month", TODAY)).toBe("2026-11");
		expect(parseMonth("last month", "2026-01-03")).toBe("2025-12");
	});
	test("'may' is a month only in context", () => {
		expect(parseMonth("may I ask how far you biked", TODAY)).toBeUndefined();
		expect(parseMonth("how far did you ride in may", TODAY)).toBe("2026-05");
		expect(parseMonth("rides may 2026", TODAY)).toBe("2026-05");
	});
	test("no month", () => expect(parseMonth("how far have you biked", TODAY)).toBeUndefined());
});

describe("keywordRoute", () => {
	test("biking", () =>
		expect(keywordRoute("how far have you biked?", TODAY)).toEqual({ kind: "tools", calls: [{ name: "rides", args: {} }] }));
	test("biking in a month", () =>
		expect(keywordRoute("how many miles did you ride last month", TODAY)).toEqual({
			kind: "tools",
			calls: [{ name: "rides", args: { month: "2026-11" } }],
		}));
	test("music", () =>
		expect(keywordRoute("what are you listening to?", TODAY)).toEqual({ kind: "tools", calls: [{ name: "now_playing", args: {} }] }));
	test("both", () =>
		expect(keywordRoute("what music do you listen to while you ride?", TODAY)).toEqual({
			kind: "tools",
			calls: [
				{ name: "rides", args: {} },
				{ name: "now_playing", args: {} },
			],
		}));
	test("help", () => {
		expect(keywordRoute("help", TODAY)).toEqual({ kind: "help" });
		expect(keywordRoute("  ", TODAY)).toEqual({ kind: "help" });
		expect(keywordRoute("what can you do?", TODAY)).toEqual({ kind: "help" });
		for (const q of ["who are you?", "Who is this", "what are you", "tell me about yourself"])
			expect(keywordRoute(q, TODAY)).toEqual({ kind: "help" });
	});
	test("anything else", () => expect(keywordRoute("where should I eat?", TODAY)).toEqual({ kind: "none" }));
});
