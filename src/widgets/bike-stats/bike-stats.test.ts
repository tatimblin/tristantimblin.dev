import { describe, expect, test } from "bun:test";
import committed from "../../data/bike-stats.csv?raw";
import { getBikeStats } from "./bike-stats";

const csv = (...rows: string[]) => ["date,rides,distance,duration", ...rows].join("\n");

describe("getBikeStats", () => {
	test("reads lifetime miles from the newest row, to a tenth (the odometer's, never rounded up)", () => {
		const stats = getBikeStats(csv("2026-09-01,10,20.4,7200", "2026-10-02,12,30.98,10800"));
		expect(stats?.miles).toBe(30.9);
	});

	test("mph is the latest riding month's, from the gaps between rows", () => {
		// October: 10 mi in 1 h, then 14 mi in 1 h → 24 mi / 2 h = 12 mph.
		// September's 20 mi in 2 h (10 mph) is a different month and not counted.
		const stats = getBikeStats(
			csv(
				"2026-09-01,1,0,0",
				"2026-09-20,5,20,7200",
				"2026-10-05,8,30,10800",
				"2026-10-20,11,44,14400",
			),
		);
		expect(stats?.mph).toBeCloseTo(12, 5);
	});

	test("a month with no riding yet reads the last month that had some", () => {
		const stats = getBikeStats(
			csv("2026-09-01,1,0,0", "2026-09-20,5,20,7200", "2026-10-03,5,20,7200"),
		);
		expect(stats?.mph).toBeCloseTo(10, 5);
	});

	test("rows out of order are sorted by date", () => {
		const stats = getBikeStats(csv("2026-10-20,11,44,14400", "2026-10-05,8,30,10800"));
		expect(stats?.miles).toBe(44);
		expect(stats?.mph).toBeCloseTo(14, 5);
	});

	test("a single row falls back to the lifetime average", () => {
		expect(getBikeStats(csv("2026-10-20,11,44,14400"))?.mph).toBeCloseTo(11, 5);
	});

	test("an empty file is null, not a throw", () => {
		expect(getBikeStats(csv())).toBeNull();
		expect(getBikeStats("")).toBeNull();
	});
});

describe("speed steps", () => {
	test("the pre-record stretch at the first row's own average, then each month's, from where it began", () => {
		const stats = getBikeStats(
			csv(
				"2026-08-30,1,10,3600", // before the record: 10 mi in 1 h
				"2026-09-20,5,30,7200", // September: 20 mi in 1 h
				"2026-10-05,8,30,7200", // no riding
				"2026-10-20,11,54,10800", // October: 24 mi in 1 h
			),
		)!;
		expect(stats.steps.map((s) => [s.label, s.at, Math.round(s.mph * 10) / 10])).toEqual([
			["PRE", 0, 10],
			["SEP", 10, 20],
			["OCT", 30, 24],
		]);
		expect(stats.lifetime).toBeCloseTo(18, 5);
		// The dial's speed and the last step agree.
		expect(stats.mph).toBeCloseTo(stats.steps.at(-1)!.mph, 6);
	});

	test("the committed file: steps rise through the miles, and end at the month's speed", () => {
		const stats = getBikeStats(committed)!;
		for (let i = 1; i < stats.steps.length; i++) expect(stats.steps[i]!.at).toBeGreaterThanOrEqual(stats.steps[i - 1]!.at);
		expect(stats.steps.at(-1)!.at).toBeLessThanOrEqual(stats.miles);
		expect(stats.mph).toBeCloseTo(stats.steps.at(-1)!.mph, 6);
	});
});
