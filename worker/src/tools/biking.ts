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

/** One of the last 7 days. The log is a snapshot a night, and a night can
 *  go missing (the nightly job failed), so a day with no snapshot is not a
 *  day off: the next snapshot's riding covers it too.
 *  - `known` false: no snapshot that day, and the riding since the one before
 *    it went on the next day that has one (whose `from` names this day), or
 *    the day is before the log starts.
 *  - `from`: this day's miles and rides cover `from` through `date`, because
 *    the days before it have no snapshot.
 *  A gap the lifetime totals didn't move across is days off (known, 0). */
export interface WeekDay {
	date: string;
	miles: number;
	rides: number;
	known: boolean;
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
	/** Each of the last 7 days, oldest first. See `WeekDay`. */
	week: WeekDay[];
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

/** The last 7 days as they read: a day with no snapshot folds into the
 *  day after it that has one (which covers both, `from` to `date`), and a
 *  day with no snapshot that nothing covers (before the log) stays, unknown. */
export function weekSpans(week: readonly WeekDay[]): WeekDay[] {
	const covered = (d: WeekDay) => week.some((e) => e.from !== undefined && e.from <= d.date && d.date < e.date);
	return week.filter((d) => d.known || !covered(d));
}

/** The last 7 days together: miles, rides, the entries ridden (a span of
 *  days counts once), the days off (a snapshot, and no riding), the days
 *  with no snapshot, and the entry with the most miles (the first, on a
 *  tie; none when there were no rides). */
export function weekTotals(week: readonly WeekDay[]) {
	const spans = weekSpans(week);
	const ridden = spans.filter((d) => d.miles > 0);
	return {
		miles: week.reduce((s, d) => s + d.miles, 0),
		rides: week.reduce((s, d) => s + d.rides, 0),
		days: ridden.length,
		off: spans.filter((d) => d.known && !d.from && d.miles === 0 && d.rides === 0).length,
		noRecord: week.filter((d) => !d.known).map((d) => d.date),
		best: ridden.reduce<WeekDay | undefined>((b, d) => (!b || d.miles > b.miles ? d : b), undefined),
	};
}

/** Everything the rides tool answers with; null when the log is empty. */
export function rides(rows: readonly RideRow[], args: { month?: string } = {}): RidesResult | null {
	const first = rows[0];
	const last = rows.at(-1);
	if (!first || !last) return null;
	const end = dayNumber(last.date);
	const start = end - 6;
	const week: WeekDay[] = Array.from({ length: 7 }, (_, i) => ({ date: dateOf(start + i), miles: 0, rides: 0, known: false }));
	const at = (n: number) => (n >= start && n <= end ? week[n - start] : undefined);
	if (at(dayNumber(first.date))) at(dayNumber(first.date))!.known = true;
	// Each row's riding is the change since the row before it, credited to
	// its own day; the days between the two have no snapshot.
	for (let i = 1; i < rows.length; i++) {
		const n = dayNumber(rows[i]!.date);
		const prev = dayNumber(rows[i - 1]!.date);
		if (n < start) continue;
		const miles = Math.max(0, rows[i]!.miles - rows[i - 1]!.miles);
		const rideCount = Math.max(0, rows[i]!.rides - rows[i - 1]!.rides);
		const day = at(n)!;
		day.known = true;
		day.miles += miles;
		day.rides += rideCount;
		if (n - prev <= 1) continue;
		// A gap. If the totals didn't move, its days were days off; if they
		// did, the riding can't be placed, so this day covers the gap.
		if (miles > 0 || rideCount > 0) day.from = dateOf(prev + 1);
		else for (let g = prev + 1; g < n; g++) if (at(g)) at(g)!.known = true;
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
