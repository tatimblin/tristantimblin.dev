import { describe, expect, test } from "bun:test";
import { addDays, daysBetween, isMonth, localDate, mondayOf, monthEnd, periodRange, prevMonth, TIME_ZONE } from "./time";

describe("localDate", () => {
	test("is the Pacific day, not UTC's", () => {
		expect(TIME_ZONE).toBe("America/Los_Angeles");
		expect(localDate(new Date("2026-12-14T01:00:00Z"))).toBe("2026-12-13");
		expect(localDate(new Date("2026-12-14T09:00:00Z"))).toBe("2026-12-14");
	});

	test("turns over at Pacific midnight on both sides of DST", () => {
		// PDT (UTC-7) in summer, PST (UTC-8) in winter.
		expect(localDate(new Date("2026-07-01T06:59:59Z"))).toBe("2026-06-30");
		expect(localDate(new Date("2026-07-01T07:00:00Z"))).toBe("2026-07-01");
		expect(localDate(new Date("2026-01-01T07:59:59Z"))).toBe("2025-12-31");
		expect(localDate(new Date("2026-01-01T08:00:00Z"))).toBe("2026-01-01");
	});

	test("on the days the clocks change", () => {
		// 2026-03-08 springs forward at 2am PST (10:00Z); 2026-11-01 falls back at 2am PDT (09:00Z).
		expect(localDate(new Date("2026-03-08T07:59:59Z"))).toBe("2026-03-07");
		expect(localDate(new Date("2026-03-09T06:59:59Z"))).toBe("2026-03-08");
		expect(localDate(new Date("2026-03-09T07:00:00Z"))).toBe("2026-03-09");
		expect(localDate(new Date("2026-11-01T06:59:59Z"))).toBe("2026-10-31");
		expect(localDate(new Date("2026-11-02T07:59:59Z"))).toBe("2026-11-01");
		expect(localDate(new Date("2026-11-02T08:00:00Z"))).toBe("2026-11-02");
	});
});

test("daysBetween: whole days, across a DST change and a year", () => {
	expect(daysBetween("2026-12-01", "2026-12-01")).toBe(0);
	expect(daysBetween("2026-03-07", "2026-03-09")).toBe(2);
	expect(daysBetween("2026-12-31", "2027-01-01")).toBe(1);
	expect(daysBetween("2026-12-08", "2026-12-01")).toBe(-7);
});

describe("addDays", () => {
	test("crosses months, years and leap days", () => {
		expect(addDays("2026-11-30", 3)).toBe("2026-12-03");
		expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
		expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
		expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
	});

	test("a DST change never moves a date", () => {
		expect(addDays("2026-03-07", 1)).toBe("2026-03-08");
		expect(addDays("2026-03-08", 1)).toBe("2026-03-09");
		expect(addDays("2026-10-31", 2)).toBe("2026-11-02");
		expect(addDays("2026-11-02", -2)).toBe("2026-10-31");
	});
});

test("mondayOf", () => {
	expect(mondayOf("2026-12-14")).toBe("2026-12-14"); // a Monday
	expect(mondayOf("2026-12-13")).toBe("2026-12-07"); // a Sunday
	expect(mondayOf("2026-12-19")).toBe("2026-12-14"); // a Saturday
	expect(mondayOf("2026-03-08")).toBe("2026-03-02"); // across spring-forward
	expect(mondayOf("2027-01-02")).toBe("2026-12-28"); // across the year
});

test("monthEnd", () => {
	expect(monthEnd("2026-02")).toBe("2026-02-28");
	expect(monthEnd("2028-02")).toBe("2028-02-29");
	expect(monthEnd("2026-12")).toBe("2026-12-31");
	expect(monthEnd("2026-04")).toBe("2026-04-30");
});

test("prevMonth", () => {
	expect(prevMonth("2026-12")).toBe("2026-11");
	expect(prevMonth("2026-10")).toBe("2026-09");
	expect(prevMonth("2026-01")).toBe("2025-12");
});

test("periodRange", () => {
	const today = "2026-12-18"; // a Friday
	expect(periodRange("today", today)).toEqual({ from: today, to: today });
	expect(periodRange("this_week", today)).toEqual({ from: "2026-12-14", to: "2026-12-20" });
	expect(periodRange("last_week", today)).toEqual({ from: "2026-12-07", to: "2026-12-13" });
	expect(periodRange("last_7_days", today)).toEqual({ from: "2026-12-12", to: today });
	expect(periodRange("last_30_days", today, { end: "2026-12-17" })).toEqual({ from: "2026-11-18", to: "2026-12-17" });
	expect(periodRange("this_month", today)).toEqual({ from: "2026-12-01", to: "2026-12-31" });
	expect(periodRange("last_month", "2026-01-05")).toEqual({ from: "2025-12-01", to: "2025-12-31" });
	expect(periodRange("this_year", today)).toEqual({ from: "2026-01-01", to: "2026-12-31" });
	expect(periodRange("last_year", today)).toEqual({ from: "2025-01-01", to: "2025-12-31" });
	expect(periodRange("all_time", today, { end: "2026-12-17" })).toEqual({ from: null, to: "2026-12-17" });
});

test("isMonth", () => {
	expect(["2026-10", "2025-01", "2026-12"].every(isMonth)).toBe(true);
	expect(["2026-13", "2026-00", "2026-1", "october", "2026-10-01", ""].some(isMonth)).toBe(false);
});
