import { describe, expect, test } from "bun:test";
import { shouldCount } from "./path";

describe("shouldCount", () => {
	test("counts on the production hosts", () => {
		expect(shouldCount({ hostname: "tristantimblin.dev" })).toBe(true);
		expect(shouldCount({ hostname: "www.tristantimblin.dev" })).toBe(true);
		expect(shouldCount({ hostname: "TristanTimblin.dev", webdriver: false })).toBe(true);
	});

	test("never under automation", () => {
		expect(shouldCount({ hostname: "tristantimblin.dev", webdriver: true })).toBe(false);
	});

	test.each([
		["localhost"],
		["127.0.0.1"],
		["abc123.tristantimblin-dev.pages.dev"],
		["media.tristantimblin.dev"],
		["tristantimblin.dev.evil.example"],
		[""],
	])("never on %p", (hostname) => {
		expect(shouldCount({ hostname })).toBe(false);
	});
});
