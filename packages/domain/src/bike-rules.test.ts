import { describe, expect, test } from "bun:test";
import { bikeBest, bikeMonth, bikeMonths, bikeTotals, bikeWeek, parseRides } from "./bike-rules";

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

describe("bikeMonth", () => {
	test("last row of the month less the last row before it", () => {
		// No snapshot Nov 28–30, and the totals moved by Dec 1: those days are in.
		expect(bikeMonth(rows, "2025-12")).toEqual({ month: "2025-12", known: true, rides: 31, miles: 40.2, hours: 2.8, from: "2025-11-28", exact: false });
	});
	test("the month the log starts in counts from its first row", () => {
		// Nov 28–30 went to December's figure.
		expect(bikeMonth(rows, "2025-11")).toMatchObject({ from: "2025-11-22", through: "2025-11-27", miles: 12.2, rides: 8, exact: false });
	});
	test("a month whose edges have snapshots is exact", () => {
		const exact = parseRides("date,rides,distance,duration\n2026-02-28,1,10,0\n2026-03-05,3,14,0\n2026-03-31,5,20,0\n2026-04-01,6,21,0\n");
		expect(bikeMonth(exact, "2026-03")).toEqual({ month: "2026-03", known: true, rides: 4, miles: 10, hours: 0, exact: true });
	});
	test("a gap the totals didn't move across keeps the edge exact", () => {
		// No snapshot Feb 26 – Mar 1 or Mar 30 – Apr 1, but nothing moved over either gap.
		const still = parseRides("date,rides,distance,duration\n2026-02-25,1,10,0\n2026-03-02,1,10,0\n2026-03-29,4,16,0\n2026-04-02,4,16,0\n");
		expect(bikeMonth(still, "2026-03")).toEqual({ month: "2026-03", known: true, rides: 3, miles: 6, hours: 0, exact: true });
	});
	test("the month the log is still in runs to its latest day, exact so far", () => {
		const m = bikeMonth(rows, "2026-01");
		expect(m).toMatchObject({ through: "2026-01-08", exact: true });
		expect(m).not.toHaveProperty("from");
	});
	test("a month outside the log is unknown", () => expect(bikeMonth(rows, "2024-05")).toEqual({ month: "2024-05", known: false }));
	// The real log's rows around its Sep 15–30, 2026 gap (22 rides in it) and Nov 30.
	test("the real log's gaps: October takes in late September, November stops on the 29th", () => {
		const real = parseRides(`date,rides,distance,duration
2025-11-22,701,937.6283337570001,396842
2026-09-14,1038,1551.353363602,571451
2026-10-01,1060,1594.5193856009998,583360
2026-10-31,1090,1648.6128380060002,599693
2026-11-01,1090,1648.6128380060002,599693
2026-11-29,1119,1703.19655213,614415
2026-12-01,1120,1705.1563562640001,614990
2026-12-12,1135,1731.803851599,623219
`);
		expect(bikeMonth(real, "2026-10")).toMatchObject({ from: "2026-09-15", exact: false, rides: 52, miles: 97.3 });
		expect(bikeMonth(real, "2026-10")).not.toHaveProperty("through");
		expect(bikeMonth(real, "2026-11")).toMatchObject({ through: "2026-11-29", exact: false, rides: 29, miles: 54.6 });
		expect(bikeMonth(real, "2026-11")).not.toHaveProperty("from");
	});
	test("bikeMonths: the last N, oldest first, through the latest day", () => {
		expect(bikeMonths(rows, 3)).toMatchObject({ months: 3, through: "2026-01-08", series: [{ month: "2025-11" }, { month: "2025-12" }, { month: "2026-01" }] });
		expect(bikeMonths([], 3)).toEqual({ months: 3, through: null, series: [] });
	});
});

describe("bikeTotals", () => {
	test("lifetime totals from the latest row, and the riding since the first", () => {
		expect(bikeTotals(rows)).toEqual({
			through: "2026-01-08",
			rides: 748,
			miles: 1010,
			hours: 115,
			mph: 8.8,
			logStart: "2025-11-22",
			sinceLogStart: { rides: 47, miles: 72.4 },
		});
		expect(bikeTotals([])).toEqual({ through: null, rides: 0, miles: 0, hours: 0, mph: 0, logStart: null, sinceLogStart: { rides: 0, miles: 0 } });
	});
});

describe("bikeWeek", () => {
	test("the last 7 days, oldest first: a day with no snapshot is unknown, and the next snapshot covers it", () => {
		const w = bikeWeek(rows, 0);
		expect(w).toMatchObject({ ago: 0, from: "2026-01-02", through: "2026-01-08" });
		expect(w.days.map((d) => d.date)).toEqual(["2026-01-02", "2026-01-03", "2026-01-04", "2026-01-05", "2026-01-06", "2026-01-07", "2026-01-08"]);
		expect(w.days.map((d) => d.miles)).toEqual([0, 0, 0, 10, 2.5, 0, 7.5]);
		expect(w.days.map((d) => d.rides)).toEqual([0, 0, 0, 5, 1, 0, 2]);
		expect(w.days.map((d) => d.known)).toEqual([false, false, false, true, true, false, true]);
		// Jan 5 is the riding since Dec 31; Jan 8 since Jan 6.
		expect(w.days.map((d) => d.from)).toEqual([undefined, undefined, undefined, "2026-01-01", undefined, undefined, "2026-01-07"]);
	});
	test("a gap the totals didn't move across is days off", () => {
		const w = bikeWeek(parseRides("date,rides,distance,duration\n2026-01-01,1,10,0\n2026-01-04,1,10,0\n2026-01-05,2,12,0\n"), 0);
		expect(w.days.map((d) => [d.date, d.known, d.miles])).toEqual([
			["2025-12-30", false, 0],
			["2025-12-31", false, 0],
			["2026-01-01", true, 0],
			["2026-01-02", true, 0],
			["2026-01-03", true, 0],
			["2026-01-04", true, 0],
			["2026-01-05", true, 2],
		]);
		expect(w.days.every((d) => d.from === undefined)).toBe(true);
	});
	test("ago: the 7 days before the last 7, a gap the next week's row covers left unknown", () => {
		const w = bikeWeek(rows, 1);
		expect(w.days.map((d) => d.date)).toEqual(["2025-12-26", "2025-12-27", "2025-12-28", "2025-12-29", "2025-12-30", "2025-12-31", "2026-01-01"]);
		// Dec 31's row covers Dec 2–31: within these days only Dec 31 is known,
		// and Jan 1 rode into Jan 5's row (the next week), so it stays unknown.
		expect(w.days.map((d) => d.known)).toEqual([false, false, false, false, false, true, false]);
		expect(w.days.at(-2)).toEqual({ date: "2025-12-31", miles: 39, rides: 30, known: true, from: "2025-12-02" });
	});
	test("ago: a later row whose gap the totals didn't move across makes days off", () => {
		const w = bikeWeek(parseRides("date,rides,distance,duration\n2026-01-01,1,10,0\n2026-01-03,2,12,0\n2026-01-20,2,12,0\n"), 2);
		expect(w.days.map((d) => [d.date, d.known, d.miles])).toEqual([
			["2025-12-31", false, 0],
			["2026-01-01", true, 0],
			["2026-01-02", false, 0],
			["2026-01-03", true, 2],
			["2026-01-04", true, 0],
			["2026-01-05", true, 0],
			["2026-01-06", true, 0],
		]);
		expect(w.days[3]!.from).toBe("2026-01-02");
	});
	test("before the log: every day unknown; an empty log: no days", () => {
		expect(bikeWeek(rows, 12).days.every((d) => !d.known)).toBe(true);
		expect(bikeWeek([], 0)).toEqual({ ago: 0, from: null, through: null, days: [] });
	});
});

describe("bikeBest", () => {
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
	test("since the log began: most miles first, a short span ranked and flagged, a long one left out", () => {
		const b = bikeBest(SYN, "all");
		expect(b.days.map((d) => [d.from ?? "", d.date, d.miles, d.days])).toEqual([
			["2026-09-03", "2026-09-05", 8, 3],
			["", "2026-09-06", 5, 1],
			["", "2026-10-03", 4, 1],
			["", "2026-09-02", 3, 1],
			["", "2026-10-02", 2.5, 1],
		]);
		expect(b).toMatchObject({ scope: "all", known: true, ridden: 5, unranked: 1 });
		expect(b.furthest).toEqual({ date: "2026-09-06", days: 1, miles: 5, rides: 1 });
	});
	test("a month: the entries ending in it", () => {
		const b = bikeBest(SYN, "2026-10");
		expect(b.days.map((d) => d.date)).toEqual(["2026-10-03", "2026-10-02"]);
		expect(b).toMatchObject({ known: true, ridden: 2, unranked: 1 });
		expect(bikeBest(SYN, "2026-11")).toMatchObject({ known: false, days: [], ridden: 0 });
		expect(bikeBest(SYN, "2026-08")).toMatchObject({ known: false, days: [] });
	});
});
