// The biking capability: Tristan's Bay Wheels rides, from the CSV the
// nightly workflow appends to (src/data/bike-stats.csv). Every row there is
// a LIFETIME total as of that day, so riding between two days is the
// difference between their rows (the same reading as the homepage card's,
// src/widgets/bike-stats/bike-stats.ts).

import { defineDataset } from "../core/source";

export interface RideRow {
	date: string;
	rides: number;
	miles: number;
	seconds: number;
}

export interface MonthRides {
	/** "2026-11". */
	key: string;
	/** False when the log has nothing for that month. */
	known: boolean;
	miles: number;
	rides: number;
	/** The month began before the log did: counted from `from` only. */
	from?: string;
}

export interface RidesResult {
	/** First and latest days in the log. */
	since: string;
	asOf: string;
	miles: number;
	rides: number;
	hours: number;
	/** Lifetime average speed. */
	mph: number;
	/** Miles and rides on each of the last 7 days, oldest first (0 on a day off). */
	week: { date: string; miles: number; rides: number }[];
	month?: MonthRides;
}

/** The CSV, header and all, into rows sorted by date. Bad lines are skipped. */
export function parseRides(text: string): RideRow[] {
	return text
		.split(/\r?\n/)
		.slice(1)
		.map((line) => {
			const [date, rides, miles, seconds] = line.split(",").map((s) => s.trim());
			return { date: date ?? "", rides: Number(rides), miles: Number(miles), seconds: Number(seconds) };
		})
		.filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.date) && [r.rides, r.miles, r.seconds].every(Number.isFinite))
		.sort((a, b) => a.date.localeCompare(b.date));
}

/** The ride log as a source: published by the site, refreshed nightly, so
 *  an hour's reuse is plenty. Malformed (another header, or no rows that
 *  read) throws, and the loader falls back to its bundled copy. */
export const rideLog = defineDataset<RideRow[]>({
	name: "bike-stats.csv",
	ttlSeconds: 3600,
	parse(text) {
		if (!/^date,rides,distance,duration\s*$/.test(text.split(/\r?\n/, 1)[0] ?? "")) throw new Error("bike-stats.csv: unexpected header");
		const rows = parseRides(text);
		if (!rows.length) throw new Error("bike-stats.csv: no rows");
		return rows;
	},
});

const dayNumber = (date: string) => Date.parse(date + "T00:00:00Z") / 864e5;
const dateOf = (n: number) => new Date(n * 864e5).toISOString().slice(0, 10);

/** Riding in one month: the last row of the month less the last row before it. */
export function monthRides(rows: readonly RideRow[], key: string): MonthRides {
	const inMonth = rows.filter((r) => r.date.startsWith(key));
	const last = inMonth.at(-1);
	if (!last) return { key, known: false, miles: 0, rides: 0 };
	const before = rows.filter((r) => r.date < key).at(-1);
	const base = before ?? inMonth[0]!;
	return {
		key,
		known: true,
		miles: Math.max(0, last.miles - base.miles),
		rides: Math.max(0, last.rides - base.rides),
		...(before ? {} : { from: base.date }),
	};
}

/** The last 7 days together: miles, rides, the days ridden, and the day
 *  with the most miles (the first, on a tie; none when there were no rides). */
export function weekTotals(week: RidesResult["week"]) {
	const ridden = week.filter((d) => d.miles > 0);
	return {
		miles: week.reduce((s, d) => s + d.miles, 0),
		rides: week.reduce((s, d) => s + d.rides, 0),
		days: ridden.length,
		best: ridden.reduce<RidesResult["week"][number] | undefined>((b, d) => (!b || d.miles > b.miles ? d : b), undefined),
	};
}

/** Everything the rides tool answers with; null when the log is empty. */
export function rides(rows: readonly RideRow[], args: { month?: string } = {}): RidesResult | null {
	const first = rows[0];
	const last = rows.at(-1);
	if (!first || !last) return null;
	const end = dayNumber(last.date);
	const week = Array.from({ length: 7 }, (_, i) => ({ date: dateOf(end - 6 + i), miles: 0, rides: 0 }));
	for (let i = 1; i < rows.length; i++) {
		const k = 6 - (end - dayNumber(rows[i]!.date));
		if (k < 0) continue;
		week[k]!.miles += Math.max(0, rows[i]!.miles - rows[i - 1]!.miles);
		week[k]!.rides += Math.max(0, rows[i]!.rides - rows[i - 1]!.rides);
	}
	const hours = last.seconds / 3600;
	return {
		since: first.date,
		asOf: last.date,
		miles: last.miles,
		rides: last.rides,
		hours,
		mph: hours > 0 ? last.miles / hours : 0,
		week,
		...(args.month ? { month: monthRides(rows, args.month) } : {}),
	};
}
