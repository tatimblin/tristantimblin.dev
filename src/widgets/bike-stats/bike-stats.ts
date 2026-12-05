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
	label: string;
}

export interface BikeStats {
	/** Lifetime miles, to a tenth (the odometer's). */
	miles: number;
	/** Average speed over the latest month with riding in it (mph). */
	mph: number;
	/** Lifetime average speed (mph), for the accessible name. */
	lifetime: number;
	/** The speed through the record, oldest first, for the entrance's
	 *  replay: the speed ring follows these as the odometer runs up. */
	steps: SpeedStep[];
}

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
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
		{ at: 0, mph: mph(first.distance, first.duration), label: "PRE" },
		...[...months.keys()].sort().map((k) => {
			const m = months.get(k)!;
			return { at: m.at, mph: mph(m.miles, m.secs), label: MONTHS[Number(k.slice(5)) - 1] ?? "" };
		}),
	];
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

/** Average speed over the newest month with riding in it: the miles and time
 *  between consecutive rows, each gap credited to the LATER row's month, summed
 *  for that month. Null when no two rows differ (one row, or no riding yet). */
function latestMonthMph(rows: Row[]): number | null {
	let month: string | null = null;
	let miles = 0;
	let secs = 0;
	for (let i = rows.length - 1; i > 0; i--) {
		const dm = rows[i].distance - rows[i - 1].distance;
		const ds = rows[i].duration - rows[i - 1].duration;
		if (dm <= 0 || ds <= 0) continue;
		const m = rows[i].date.slice(0, 7);
		if (month === null) month = m;
		else if (m !== month) break;
		miles += dm;
		secs += ds;
	}
	return secs > 0 ? miles / (secs / 3600) : null;
}

/** The newest reading, or null when the CSV has no rows (a fresh or
 *  truncated file must not fail the build; the widget is left out). */
export function getBikeStats(text: string = csv): BikeStats | null {
	// Sorted by date (YYYY-MM-DD compares as a string). The writer upserts one
	// sorted row per date; the sort is a cheap guard against a stray reorder.
	const rows = parse(text).sort((a, b) => a.date.localeCompare(b.date));
	if (rows.length === 0) return null;
	const latest = rows[rows.length - 1];

	// Falls back to the lifetime average when there's no month to measure.
	const lifetime = mph(latest.distance, latest.duration);

	return {
		miles: Math.floor(latest.distance * 10) / 10,
		mph: latestMonthMph(rows) ?? lifetime,
		lifetime,
		steps: speedSteps(rows),
	};
}
