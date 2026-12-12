import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { monthRides, parseRides, rides, weekSpans, weekTotals } from "./biking";

const CSV = `date,rides,distance,duration
2025-11-22,701,937.6,396842
2025-11-27,709,949.8,399959
2025-12-01,710,951.0,400300
2025-12-31,740,990.0,410000
2026-01-05,745,1000.0,412000
2026-01-06,746,1002.5,412600
2026-01-08,748,1010.0,414000
bad,line
`;
const rows = parseRides(CSV);

describe("parseRides", () => {
	test("skips the header and bad lines", () => expect(rows).toHaveLength(7));
	test("sorts by date", () => {
		const shuffled = parseRides("date,rides,distance,duration\n2026-01-02,2,2,2\n2026-01-01,1,1,1\n");
		expect(shuffled.map((r) => r.date)).toEqual(["2026-01-01", "2026-01-02"]);
	});
});

describe("monthRides", () => {
	test("last row of the month less the last row before it", () => {
		const m = monthRides(rows, "2025-12");
		expect(m.known).toBe(true);
		expect(m.miles).toBeCloseTo(990.0 - 949.8, 5);
		expect(m.rides).toBe(31);
		expect(m.from).toBeUndefined();
	});
	test("the month the log starts in counts from its first row", () => {
		const m = monthRides(rows, "2025-11");
		expect(m.from).toBe("2025-11-22");
		expect(m.miles).toBeCloseTo(12.2, 5);
		expect(m.rides).toBe(8);
	});
	test("a month outside the log is unknown", () => expect(monthRides(rows, "2024-05").known).toBe(false));
});

describe("rides", () => {
	test("lifetime totals from the latest row", () => {
		const r = rides(rows)!;
		expect(r.since).toBe("2025-11-22");
		expect(r.asOf).toBe("2026-01-08");
		expect(r.miles).toBe(1010);
		expect(r.rides).toBe(748);
		expect(r.hours).toBeCloseTo(414000 / 3600, 5);
		expect(r.mph).toBeCloseTo(1010 / (414000 / 3600), 5);
	});
	test("the last 7 days, oldest first: a day with no snapshot is unknown, and the next snapshot covers it", () => {
		const week = rides(rows)!.week;
		expect(week.map((d) => d.date)).toEqual([
			"2026-01-02", "2026-01-03", "2026-01-04", "2026-01-05", "2026-01-06", "2026-01-07", "2026-01-08",
		]);
		expect(week.map((d) => d.miles)).toEqual([0, 0, 0, 10, 2.5, 0, 7.5]);
		expect(week.map((d) => d.rides)).toEqual([0, 0, 0, 5, 1, 0, 2]);
		expect(week.map((d) => d.known)).toEqual([false, false, false, true, true, false, true]);
		// Jan 5 is the riding since Dec 31; Jan 8 since Jan 6.
		expect(week.map((d) => d.from)).toEqual([undefined, undefined, undefined, "2026-01-01", undefined, undefined, "2026-01-07"]);
	});
	test("the week's total is the log's change over it, gaps and all", () => {
		const t = weekTotals(rides(rows)!.week);
		expect(t.miles).toBeCloseTo(1010 - 990, 5);
		expect(t.rides).toBe(748 - 740);
	});
	test("a gap the totals didn't move across is days off", () => {
		const r = rides(parseRides("date,rides,distance,duration\n2026-01-01,1,10,0\n2026-01-04,1,10,0\n2026-01-05,2,12,0\n"))!;
		expect(r.week.map((d) => [d.date, d.known, d.miles])).toEqual([
			["2025-12-30", false, 0],
			["2025-12-31", false, 0],
			["2026-01-01", true, 0],
			["2026-01-02", true, 0],
			["2026-01-03", true, 0],
			["2026-01-04", true, 0],
			["2026-01-05", true, 2],
		]);
		expect(r.week.every((d) => d.from === undefined)).toBe(true);
		// Before the log is unknown too, but nothing covers it.
		expect(weekSpans(r.week)).toHaveLength(7);
		expect(weekTotals(r.week)).toMatchObject({ off: 4, noRecord: ["2025-12-30", "2025-12-31"], days: 1 });
	});
	test("spans fold a day with no snapshot into the day that covers it", () => {
		expect(weekSpans(rides(rows)!.week).map((d) => [d.from ?? "", d.date])).toEqual([
			["2026-01-01", "2026-01-05"],
			["", "2026-01-06"],
			["2026-01-07", "2026-01-08"],
		]);
	});
	test("the week's totals and its best entry", () => {
		const t = weekTotals(rides(rows)!.week);
		expect(t).toEqual({
			miles: 20,
			rides: 8,
			days: 3,
			off: 0,
			noRecord: ["2026-01-02", "2026-01-03", "2026-01-04", "2026-01-07"],
			best: { date: "2026-01-05", miles: 10, rides: 5, known: true, from: "2026-01-01" },
		});
		expect(weekTotals([{ date: "2026-01-01", miles: 0, rides: 0, known: true }])).toEqual({ miles: 0, rides: 0, days: 0, off: 1, noRecord: [], best: undefined });
	});
	test("an empty log", () => expect(rides([])).toBeNull());
	test("the real log parses", () => {
		const real = parseRides(readFileSync(new URL("../../../src/data/bike-stats.csv", import.meta.url), "utf8"));
		expect(real.length).toBeGreaterThan(10);
		expect(rides(real)!.miles).toBeGreaterThan(900);
	});
});
