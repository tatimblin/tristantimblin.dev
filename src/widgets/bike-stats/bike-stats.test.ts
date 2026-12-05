import { describe, expect, test } from "bun:test";
import committed from "../../data/bike-stats.csv?raw";
import { getBikeStats, paving, recentDays } from "./bike-stats";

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
		expect(stats.steps.map((s) => [s.at, Math.round(s.mph * 10) / 10])).toEqual([
			[0, 10], // before the record
			[10, 20], // September
			[30, 24], // October
		]);
		expect(stats.lifetime).toBeCloseTo(18, 5);
	});

	test("the committed file: steps rise through the miles", () => {
		const stats = getBikeStats(committed)!;
		for (let i = 1; i < stats.steps.length; i++) expect(stats.steps[i]!.at).toBeGreaterThanOrEqual(stats.steps[i - 1]!.at);
		expect(stats.steps.at(-1)!.at).toBeLessThanOrEqual(stats.miles);
	});
});

describe("recent days", () => {
	const row = (date: string, distance: number) => ({ date, distance, duration: 0 });
	test("each day's gain, oldest first, 0 on a day off; a skipped day's riding lands on the next row", () => {
		const rows = [row("2026-11-28", 100), row("2026-11-29", 103), row("2026-12-01", 109), row("2026-12-02", 109)];
		expect(recentDays(rows, 4)).toEqual([3, 0, 6, 0]);
	});
	test("the committed file: two weeks, none negative", () => {
		const r = getBikeStats(committed)!.recent;
		expect(r).toHaveLength(14);
		for (const m of r) expect(m).toBeGreaterThanOrEqual(0);
	});
});

describe("paving", () => {
	const row = (date: string, rides: number, distance: number) => ({ date, rides, distance, duration: 0 });
	test("a block a month from where its riding began; deeper for longer rides; a thin month stays 0", () => {
		const p = paving([
			row("2026-01-01", 0, 0),
			row("2026-01-31", 10, 15), // Jan: 1.5 mi a ride
			row("2026-02-28", 20, 36), // Feb: 2.1
			row("2026-03-31", 30, 54), // Mar: 1.8
			row("2026-04-30", 32, 60), // Apr: 3.0, but 2 rides
		]);
		expect(p).toEqual([
			{ at: 0, level: 0 },
			{ at: 15, level: 3 },
			{ at: 36, level: 2 },
			{ at: 54, level: 0 },
		]);
	});
});
