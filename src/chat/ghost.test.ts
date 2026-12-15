import { describe, expect, test } from "bun:test";
import { completionFor } from "./ghost";

describe("the ghost suggestion", () => {
	const qs = ["how far have you biked?", "how much did you ride last month?", "help"];
	test("the rest of the first question the line begins, any case", () => {
		expect(completionFor("how f", qs)).toBe("ar have you biked?");
		expect(completionFor("HOW M", qs)).toBe("uch did you ride last month?");
		expect(completionFor("he", qs)).toBe("lp");
	});
	test("nothing for an empty line, a whole question, or no match", () => {
		expect(completionFor("", qs)).toBeNull();
		expect(completionFor("  ", qs)).toBeNull();
		expect(completionFor("help", qs)).toBeNull();
		expect(completionFor("what", qs)).toBeNull();
	});
});
