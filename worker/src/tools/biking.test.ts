import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { monthRides, parseRides, rides, weekTotals } from "./biking";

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
	test("the last 7 days, oldest first, with days off at 0", () => {
		const week = rides(rows)!.week;
		expect(week.map((d) => d.date)).toEqual([
			"2026-01-02", "2026-01-03", "2026-01-04", "2026-01-05", "2026-01-06", "2026-01-07", "2026-01-08",
		]);
		expect(week.map((d) => d.miles)).toEqual([0, 0, 0, 10, 2.5, 0, 7.5]);
		expect(week.map((d) => d.rides)).toEqual([0, 0, 0, 5, 1, 0, 2]);
	});
	test("the week's totals and its best day", () => {
		const t = weekTotals(rides(rows)!.week);
		expect(t).toEqual({ miles: 20, rides: 8, days: 3, best: { date: "2026-01-05", miles: 10, rides: 5 } });
		expect(weekTotals([{ date: "2026-01-01", miles: 0, rides: 0 }])).toEqual({ miles: 0, rides: 0, days: 0, best: undefined });
	});
	test("an empty log", () => expect(rides([])).toBeNull());
	test("the real log parses", () => {
		const real = parseRides(readFileSync(new URL("../../../src/data/bike-stats.csv", import.meta.url), "utf8"));
		expect(real.length).toBeGreaterThan(10);
		expect(rides(real)!.miles).toBeGreaterThan(900);
	});
});
