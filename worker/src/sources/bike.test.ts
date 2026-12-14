import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { monthEnd } from "@whois/domain/time";
import { bestDays, entries, monthRides, parseRides, rides, weekSpans, weekTotals } from "./bike";
import { testDB } from "../../../data/src/db.test-helper";
import { importSQL } from "../../../data/src/bike/import";
import { bikeMonths } from "../../../data/src/bike/tools";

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
		// No snapshot Nov 28–30, and the totals moved by Dec 1: those days are in.
		expect(m.from).toBe("2025-11-28");
		expect(m.to).toBeUndefined();
		expect(m.exact).toBe(false);
	});
	test("the month the log starts in counts from its first row", () => {
		const m = monthRides(rows, "2025-11");
		expect(m.from).toBe("2025-11-22");
		// Nov 28–30 went to December's figure.
		expect(m.to).toBe("2025-11-27");
		expect(m.miles).toBeCloseTo(12.2, 5);
		expect(m.rides).toBe(8);
	});
	test("a month whose edges have snapshots is exact", () => {
		const exact = parseRides("date,rides,distance,duration\n2026-02-28,1,10,0\n2026-03-05,3,14,0\n2026-03-31,5,20,0\n2026-04-01,6,21,0\n");
		expect(monthRides(exact, "2026-03")).toEqual({ key: "2026-03", known: true, miles: 10, rides: 4, exact: true });
	});
	test("a gap the totals didn't move across keeps the edge exact", () => {
		// No snapshot Feb 26 – Mar 1 or Mar 30 – Apr 1, but nothing moved over either gap.
		const still = parseRides("date,rides,distance,duration\n2026-02-25,1,10,0\n2026-03-02,1,10,0\n2026-03-29,4,16,0\n2026-04-02,4,16,0\n");
		expect(monthRides(still, "2026-03")).toEqual({ key: "2026-03", known: true, miles: 6, rides: 3, exact: true });
	});
	test("a month the log is still in runs to its latest day", () => {
		const m = monthRides(rows, "2026-01");
		expect(m).toMatchObject({ to: "2026-01-08", exact: false });
		expect(m.from).toBeUndefined();
	});
	test("a month outside the log is unknown", () => expect(monthRides(rows, "2024-05").known).toBe(false));
	test("the monthEnd of February", () => {
		expect(monthEnd("2026-02")).toBe("2026-02-28");
		expect(monthEnd("2028-02")).toBe("2028-02-29");
		expect(monthEnd("2026-12")).toBe("2026-12-31");
	});
	// The real log: no snapshot Sep 15–30, 2026, and 22 rides happened in it.
	test("the real log: October takes in late September, November stops on the 29th", () => {
		const real = parseRides(readFileSync(new URL("../../../src/data/bike-stats.csv", import.meta.url), "utf8"));
		const oct = monthRides(real, "2026-10");
		expect(oct).toMatchObject({ from: "2026-09-15", exact: false, rides: 52 });
		expect(oct.to).toBeUndefined();
		expect(oct.miles).toBeCloseTo(1648.613 - 1551.353, 2);
		const nov = monthRides(real, "2026-11");
		expect(nov).toMatchObject({ to: "2026-11-29", exact: false, rides: 29 });
		expect(nov.from).toBeUndefined();
		expect(nov.miles).toBeCloseTo(1703.197 - 1648.613, 2);
	});
	// One month rule: the data Worker's bike.months decides `from`, `to` and
	// `exact`, and monthRides, over the same log, has to agree with it. The one
	// difference is said: rides calls the month in progress not exact (it
	// captions it "so far"), bike.months exact so far.
	test("the real log: every month matches bike.months (data/src/bike/tools.ts)", async () => {
		const csv = readFileSync(new URL("../../../src/data/bike-stats.csv", import.meta.url), "utf8");
		const db = testDB();
		db.sqlite.exec(importSQL(csv));
		const { through, series } = await bikeMonths(db, { months: 36 });
		const real = parseRides(csv);
		expect(series.find((b) => b.month === "2026-10")).toMatchObject({ from: "2026-09-15", exact: false });
		for (const b of series) {
			const m = monthRides(real, b.month);
			expect(m.known).toBe(b.known);
			if (!b.known) continue;
			expect({ from: m.from, to: m.to }).toEqual({ from: b.from, to: b.to });
			expect(m.exact || (!m.from && m.to === through)).toBe(b.exact);
		}
	});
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
	test("since the log started: the latest row less the first, not the lifetime totals", () => {
		const r = rides(rows)!;
		expect(r.sinceLog.rides).toBe(748 - 701);
		expect(r.sinceLog.miles).toBeCloseTo(1010 - 937.6, 5);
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
	test("weeksAgo: the 7 days before the last 7, a gap the next week's row covers left unknown", () => {
		const r = rides(rows, { weeksAgo: 1 })!;
		expect(r.weeksAgo).toBe(1);
		expect(r.week.map((d) => d.date)).toEqual([
			"2025-12-26", "2025-12-27", "2025-12-28", "2025-12-29", "2025-12-30", "2025-12-31", "2026-01-01",
		]);
		// Dec 31's row covers Dec 2–31: within these days only Dec 31 is known,
		// and Jan 1 rode into Jan 5's row (the next week), so it stays unknown.
		expect(r.week.map((d) => d.known)).toEqual([false, false, false, false, false, true, false]);
		expect(r.week.at(-2)).toEqual({ date: "2025-12-31", miles: 39, rides: 30, known: true, from: "2025-12-02" });
		expect(rides(rows)!.weeksAgo).toBe(0);
	});
	test("weeksAgo: a later row whose gap the totals didn't move across makes days off", () => {
		const r = rides(parseRides("date,rides,distance,duration\n2026-01-01,1,10,0\n2026-01-03,2,12,0\n2026-01-20,2,12,0\n"), { weeksAgo: 2 })!;
		expect(r.week.map((d) => [d.date, d.known, d.miles])).toEqual([
			["2025-12-31", false, 0],
			["2026-01-01", true, 0],
			["2026-01-02", false, 0],
			["2026-01-03", true, 2],
			["2026-01-04", true, 0],
			["2026-01-05", true, 0],
			["2026-01-06", true, 0],
		]);
		expect(r.week[3]!.from).toBe("2026-01-02");
	});
	test("weeksAgo before the log: every day unknown", () => {
		expect(rides(rows, { weeksAgo: 12 })!.week.every((d) => !d.known)).toBe(true);
	});
	test("an empty log", () => expect(rides([])).toBeNull());
	test("the real log parses", () => {
		const real = parseRides(readFileSync(new URL("../../../src/data/bike-stats.csv", import.meta.url), "utf8"));
		expect(real.length).toBeGreaterThan(10);
		expect(rides(real)!.miles).toBeGreaterThan(900);
	});
});

describe("entries and bestDays", () => {
	// Sep 3–4 missing (the totals moved: Sep 5 covers Sep 3–5), Sep 8–30
	// missing across more than a week, Sep 7 a day off.
	const SYN = parseRides(`date,rides,distance,duration
2026-09-01,100,500.0,0
2026-09-02,102,503.0,0
2026-09-05,106,511.0,0
2026-09-06,107,516.0,0
2026-09-07,107,516.0,0
2026-10-01,120,560.0,0
2026-10-02,121,562.5,0
2026-10-03,123,566.5,0
`);
	test("each snapshot's change since the one before, a gap the totals moved over as a span", () => {
		const e = entries(SYN);
		expect(e.map((x) => [x.from ?? "", x.date, x.miles, x.rides])).toEqual([
			["", "2026-09-02", 3, 2],
			["2026-09-03", "2026-09-05", 8, 4],
			["", "2026-09-06", 5, 1],
			["", "2026-09-07", 0, 0],
			["2026-09-08", "2026-10-01", 44, 13],
			["", "2026-10-02", 2.5, 1],
			["", "2026-10-03", 4, 2],
		]);
	});
	test("since the log began: most miles first, a short span ranked and flagged, a long one left out", () => {
		const b = bestDays(SYN);
		expect(b.days.map((d) => [d.from ?? "", d.date, d.miles, d.days])).toEqual([
			["2026-09-03", "2026-09-05", 8, 3],
			["", "2026-09-06", 5, 1],
			["", "2026-10-03", 4, 1],
			["", "2026-09-02", 3, 1],
			["", "2026-10-02", 2.5, 1],
		]);
		expect(b).toMatchObject({ scope: "all", known: true, ridden: 5, unranked: 1 });
		expect(b.furthestDay).toMatchObject({ date: "2026-09-06", miles: 5 });
	});
	test("a month: the entries ending in it", () => {
		const b = bestDays(SYN, "2026-10");
		expect(b.days.map((d) => d.date)).toEqual(["2026-10-03", "2026-10-02"]);
		expect(b).toMatchObject({ known: true, ridden: 2, unranked: 1 });
		expect(bestDays(SYN, "2026-11")).toMatchObject({ known: false, days: [], ridden: 0 });
		expect(bestDays(SYN, "2026-08")).toMatchObject({ known: false, days: [] });
	});
	test("rides carries them only when asked", () => {
		expect(rides(SYN)!.best).toBeUndefined();
		expect(rides(SYN, { best: "2026-09" })!.best!.days).toHaveLength(3);
	});
});
