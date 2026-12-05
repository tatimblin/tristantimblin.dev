// Baywheels stats — read at build time (frontmatter runs in Node) from the CSV
// that the nightly workflow appends to (it writes to this file's path — keep
// them in sync). BikeStats.astro consumes the normalized
// shape returned by getBikeStats().
//
// CSV schema: `date,rides,distance,duration`
//   date     — YYYY-MM-DD
//   rides    — integer count
//   distance — miles (float; the API's totalDistance.value)
//   duration — seconds (float/int)
// Every row is a LIFETIME total as of that day, not the day's riding: the
// difference between two rows is what was ridden between them.
// Vite inlines the CSV contents as a string at build time, so the data is
// bundled with the page — no filesystem read at render time.
import csv from "../../data/bike-stats.csv?raw";

export interface Row {
	date: string;
	distance: number;
	duration: number;
}

/** One step of the dial's speed through the record: from `at` lifetime
 *  miles on, the average speed was `mph` (a month's, by the month's own
 *  riding; the first step is the stretch before the record began). */
export interface SpeedStep {
	at: number;
	mph: number;
}

export interface BikeStats {
	/** Lifetime miles, to a tenth (the odometer's). */
	miles: number;
	/** Average speed over the latest month with riding in it (mph): the last
	 *  step's (the lifetime average when no two rows differ). */
	mph: number;
	/** Lifetime average speed (mph), for the accessible name. */
	lifetime: number;
	/** The speed through the record, oldest first, for the entrance's
	 *  replay: the speed ring follows these as the odometer runs up. */
	steps: SpeedStep[];
	/** Miles ridden each day of the last RECENT_DAYS, oldest first (0 on a
	 *  day off), for the entrance's tail: it plays them a day at a time. */
	recent: number[];
	/** The violet's paving: the miles where each month's riding began. */
	cuts: number[];
	/** The long days: each [from, to] in lifetime miles, a day of LONG_MI or
	 *  more (well past the commute's usual ~4). */
	long: [number, number][];
}

/** A day this long had a ride well past the commute. */
export const LONG_MI = 6;

/** Where each month's riding began: the row before its first gain. */
export function monthCuts(rows: readonly Row[]): number[] {
	const seen = new Set<string>();
	const cuts: number[] = [];
	for (let i = 1; i < rows.length; i++) {
		const key = rows[i]!.date.slice(0, 7);
		if (rows[i]!.distance <= rows[i - 1]!.distance || seen.has(key)) continue;
		seen.add(key);
		cuts.push(rows[i - 1]!.distance);
	}
	return cuts;
}

/** The days of LONG_MI or more, from rows a day apart only: a row after a
 *  gap in the export holds several days' riding, which says nothing about
 *  any one of them. */
export function longDays(rows: readonly Row[]): [number, number][] {
	const day = (date: string) => Date.parse(date + "T00:00:00Z") / 864e5;
	const out: [number, number][] = [];
	for (let i = 1; i < rows.length; i++) {
		const [a, b] = [rows[i - 1]!, rows[i]!];
		if (day(b.date) - day(a.date) === 1 && b.distance - a.distance >= LONG_MI) out.push([a.distance, b.distance]);
	}
	return out;
}

/** How many days the entrance plays one at a time. */
export const RECENT_DAYS = 14;

const mph = (miles: number, secs: number) => (secs > 0 ? miles / (secs / 3600) : 0);

/** Each month's average speed, by the gaps between rows credited to the
 *  LATER row's month, starting where the month's riding started; and before
 *  them, the stretch from 0 to the first row at that row's own average (the
 *  record has no months for it). */
export function speedSteps(rows: readonly Row[]): SpeedStep[] {
	if (!rows.length) return [];
	const months = new Map<string, { at: number; miles: number; secs: number }>();
	for (let i = 1; i < rows.length; i++) {
		const dm = rows[i]!.distance - rows[i - 1]!.distance;
		const ds = rows[i]!.duration - rows[i - 1]!.duration;
		if (dm <= 0 || ds <= 0) continue;
		const key = rows[i]!.date.slice(0, 7);
		const m = months.get(key) ?? { at: rows[i - 1]!.distance, miles: 0, secs: 0 };
		m.miles += dm;
		m.secs += ds;
		months.set(key, m);
	}
	const first = rows[0]!;
	return [
		{ at: 0, mph: mph(first.distance, first.duration) },
		...[...months.keys()].sort().map((k) => {
			const m = months.get(k)!;
			return { at: m.at, mph: mph(m.miles, m.secs) };
		}),
	];
}

/** Miles ridden on each of the `n` days up to and including the latest row's,
 *  oldest first: each row's gain over the row before it, on that row's day.
 *  A day with no row is 0 (an export that skipped days puts their riding on
 *  the next row's). */
export function recentDays(rows: readonly Row[], n = RECENT_DAYS): number[] {
	if (!rows.length) return [];
	const day = (date: string) => Date.parse(date + "T00:00:00Z") / 864e5;
	const end = day(rows.at(-1)!.date);
	const out = new Array<number>(n).fill(0);
	for (let i = 1; i < rows.length; i++) {
		const k = n - 1 - (end - day(rows[i]!.date));
		if (k >= 0) out[k]! += Math.max(0, rows[i]!.distance - rows[i - 1]!.distance);
	}
	return out;
}

// Minimal CSV parse — the file is a flat numeric table with a header row, so a
// hand-rolled split avoids pulling in a parser dependency.
function parse(text: string): Row[] {
	const lines = text.split(/\r?\n/).filter((l) => l.trim() !== "");
	return lines
		.slice(1) // drop header
		.map((line) => {
			const [date, , distance, duration] = line.split(","); // rides: not shown
			return {
				date: date?.trim() ?? "",
				distance: Number(distance),
				duration: Number(duration),
			};
		})
		.filter((r) => r.date !== "" && Number.isFinite(r.distance) && Number.isFinite(r.duration));
}

/** The newest reading, or null when the CSV has no rows (a fresh or
 *  truncated file must not fail the build; the widget is left out). */
export function getBikeStats(text: string = csv): BikeStats | null {
	// Sorted by date (YYYY-MM-DD compares as a string). The writer upserts one
	// sorted row per date; the sort is a cheap guard against a stray reorder.
	const rows = parse(text).sort((a, b) => a.date.localeCompare(b.date));
	if (rows.length === 0) return null;
	const latest = rows[rows.length - 1]!;
	const steps = speedSteps(rows);
	return {
		miles: Math.floor(latest.distance * 10) / 10,
		mph: steps.at(-1)!.mph,
		lifetime: mph(latest.distance, latest.duration),
		steps,
		recent: recentDays(rows),
		cuts: monthCuts(rows),
		long: longDays(rows),
	};
}
