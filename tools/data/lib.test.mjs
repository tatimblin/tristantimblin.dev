import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { checkBike, MAX_AGE_MS, staleness } from "./lib.mjs";

const committed = readFileSync(new URL("../../src/data/bike-stats.csv", import.meta.url), "utf8");

describe("checkBike", () => {
	test("the committed file passes against itself, and a new day passes", () => {
		expect(checkBike(committed, committed)).toBeNull();
		expect(checkBike(`${committed.trimEnd()}\n2099-01-01,9999,9999.5,999999\n`, committed)).toBeNull();
	});
	test("refuses a lost history, a bad header and junk rows", () => {
		const head = committed.split("\n").slice(0, 3).join("\n");
		expect(checkBike(head, committed)).toMatch(/fewer rows/);
		expect(checkBike(committed.replace("date,rides", "day,rides"), committed)).toMatch(/bad header/);
		expect(checkBike(`${committed.trimEnd()}\n<!DOCTYPE html>\n`, committed)).toMatch(/malformed/);
	});
});

describe("staleness", () => {
	const now = Date.parse("2026-12-13T14:00:00Z");
	test("today's run is fresh; a missed day or no header is not", () => {
		expect(staleness("2026-12-13T13:47:30Z", now)).toBeNull();
		expect(staleness(new Date(now - MAX_AGE_MS - 1).toISOString(), now)).toMatch(/built 26h ago/);
		expect(staleness(null, now)).toMatch(/no x-built-at/);
	});
});
