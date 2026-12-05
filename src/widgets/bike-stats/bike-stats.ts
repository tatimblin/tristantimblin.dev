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
	/** Lifetime rides (0 where a test leaves it out). */
	rides?: number;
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
	/** The violet's paving: where each month's riding began, and how long
	 *  its rides ran on average, as a level 0–3 (deeper is longer). */
	paving: Pave[];
}

/** A month's block of the violet: from `at` lifetime miles, `level` 0–3 by
 *  its average ride length, among the months with MIN_RIDES or more (a
 *  month of a few rides says little; it stays 0). */
export interface Pave {
	at: number;
	level: number;
}
const MIN_RIDES = 10;

export function paving(rows: readonly Row[]): Pave[] {
	const months = new Map<string, { at: number; miles: number; rides: number }>();
	for (let i = 1; i < rows.length; i++) {
		const dm = rows[i]!.distance - rows[i - 1]!.distance;
		if (dm <= 0) continue;
		const key = rows[i]!.date.slice(0, 7);
		const m = months.get(key) ?? { at: rows[i - 1]!.distance, miles: 0, rides: 0 };
		m.miles += dm;
		m.rides += (rows[i]!.rides ?? 0) - (rows[i - 1]!.rides ?? 0);
		months.set(key, m);
	}
	const list = [...months.keys()].sort().map((k) => months.get(k)!);
	const per = list.filter((m) => m.rides >= MIN_RIDES).map((m) => m.miles / m.rides);
	const [lo, hi] = [Math.min(...per), Math.max(...per)];
	return list.map((m) => ({
		at: m.at,
		level: m.rides >= MIN_RIDES && hi > lo ? Math.round(((m.miles / m.rides - lo) / (hi - lo)) * 3) : 0,
	}));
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
			const [date, rides, distance, duration] = line.split(",");
			return {
				date: date?.trim() ?? "",
				rides: Number(rides) || 0,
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
		paving: paving(rows),
	};
}
