// The biking capability: Tristan's Bay Wheels rides, from the CSV the
// nightly workflow appends to (src/data/bike-stats.csv). Every row there is
// a LIFETIME total as of that day, so riding between two days is the
// difference between their rows (the same reading as the homepage card's,
// src/widgets/bike-stats/bike-stats.ts).

import { monthEnd } from "@whois/domain/time";
import { z } from "zod";
import { defineDataset, defineRpc, IsoDay, RPC_TTL } from "../core/source";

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
	/** The first day the figure covers, when it isn't the 1st: the log's
	 *  first day (the month began before the log did), or a day in the month
	 *  before (the log has no snapshot across the 1st and the totals moved
	 *  over the gap, so that riding can't be split off). */
	from?: string;
	/** The last day the figure covers, when it isn't the month's last: the
	 *  log's latest day (the month isn't over), or its last snapshot in the
	 *  month (the nights after it are missing and the totals moved before
	 *  the next one, which the following month counts instead). */
	to?: string;
	/** True when the figure covers exactly the month, the 1st to its last
	 *  day; false whenever `from` or `to` is set. */
	exact: boolean;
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
	/** Riding since the log's first day: the latest row less the first.
	 *  The lifetime totals above include the account's riding before it. */
	sinceLog: { miles: number; rides: number };
	/** Seven days, oldest first: the last 7 of the log, or, with
	 *  `weeksAgo`, the 7 before those, and so on. See `WeekDay`. */
	week: WeekDay[];
	/** Which 7 days `week` is: 0 for the log's last 7, 1 for the 7 before. */
	weeksAgo: number;
	month?: MonthRides;
	/** The days with the most riding, when asked for (`best`). */
	best?: BestDays;
}

/** One snapshot's riding: the change since the snapshot before it
 *  (`prev`), credited to its own day. Across a gap the totals moved over,
 *  it covers every day from `from` through `date`, since the riding can't
 *  be split by day; a gap they didn't move across was days off. */
export interface Entry {
	date: string;
	prev: string;
	miles: number;
	rides: number;
	from?: string;
}

/** The longest span of days the best days rank: a missed night or a few,
 *  up to a week. A longer gap's riding is weeks of it, not a day's. */
export const MAX_BEST_SPAN = 7;

/** How many entries the best days keep. */
export const BEST_COUNT = 5;

/** The days with the most miles, since the log began or in one month. */
export interface BestDays {
	/** "all", or the month: "2026-10". */
	scope: string;
	/** False when the log has nothing for the month (before it starts, or
	 *  no snapshot in it). Always true for "all". */
	known: boolean;
	/** The top entries, most miles first (the earlier on a tie). A day, or a
	 *  span (`from`, `days` > 1) of days the log missed counted together:
	 *  never one day's riding. */
	days: (Entry & { days: number })[];
	/** The entries with riding in the scope that rank (spans of up to
	 *  MAX_BEST_SPAN days). */
	ridden: number;
	/** The single day (not a span) with the most miles, when there is one. */
	furthestDay?: Entry & { days: number };
	/** Spans longer than MAX_BEST_SPAN with riding, left out of the ranking. */
	unranked: number;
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

/** The ride log as a source: the Data Worker's "bike" snapshot (bike_daily,
 *  the rows the activity card's bike.months reads), the site's nightly copy
 *  when it can't be reached. It changes daily, so an hour's reuse is plenty.
 *  Malformed (another header, or no rows that read) throws, and the loader
 *  falls back to the next copy. */
export const rideLog = defineDataset<RideRow[]>({
	name: "bike-stats.csv",
	data: "bike",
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

const same = (a: RideRow, b: RideRow) => a.miles === b.miles && a.rides === b.rides;

/** Riding in one month: the last row of the month less the last row before
 *  it, which covers the day after that row through the month's last row.
 *  The log can miss nights, so that span isn't always the month: across a
 *  gap the totals moved over, it starts before the 1st (`from`) or stops
 *  short of the month's end (`to`), the same way a missed night folds into
 *  the next day in the week. A gap the totals didn't move across is days
 *  off, and the month's edge stays exact. */
export function monthRides(rows: readonly RideRow[], key: string): MonthRides {
	const inMonth = rows.filter((r) => r.date.startsWith(key));
	const first = inMonth[0];
	const last = inMonth.at(-1);
	if (!first || !last) return { key, known: false, miles: 0, rides: 0, exact: false };
	const before = rows.filter((r) => r.date < key).at(-1);
	const after = rows.find((r) => r.date > last.date);
	const base = before ?? first;
	const firstDay = `${key}-01`;
	const lastDay = monthEnd(key);
	// Before the log: from its first row. Across a gap into the month the
	// totals moved over: from the day after the row before it.
	const start = !before ? first.date : dateOf(dayNumber(before.date) + 1) < firstDay && !same(before, first) ? dateOf(dayNumber(before.date) + 1) : firstDay;
	// The month's last row, unless the nights after it to the next row were days off.
	const end = last.date === lastDay || (after && same(last, after)) ? lastDay : last.date;
	return {
		key,
		known: true,
		miles: Math.max(0, last.miles - base.miles),
		rides: Math.max(0, last.rides - base.rides),
		// The log's first day is named even on a 1st: the figure is the riding after its snapshot.
		...(start !== firstDay || !before ? { from: start } : {}),
		...(end !== lastDay ? { to: end } : {}),
		exact: start === firstDay && !!before && end === lastDay,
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

/** Each snapshot's riding but the first's (see `Entry`), oldest first. */
export function entries(rows: readonly RideRow[]): Entry[] {
	return rows.slice(1).map((row, i) => {
		const before = rows[i]!;
		const miles = Math.max(0, row.miles - before.miles);
		const rides = Math.max(0, row.rides - before.rides);
		const gap = dayNumber(row.date) - dayNumber(before.date) > 1;
		return { date: row.date, prev: before.date, miles, rides, ...(gap && (miles > 0 || rides > 0) ? { from: dateOf(dayNumber(before.date) + 1) } : {}) };
	});
}

/** Days an entry covers, both ends counted. */
export const entryDays = (e: { date: string; from?: string }) => (e.from ? dayNumber(e.date) - dayNumber(e.from) + 1 : 1);

/** The days with the most miles since the log began ("all") or in a
 *  month (the entries whose last day is in it, as a month's figure counts
 *  a span across its 1st). A span of missed nights ranks, flagged, up to
 *  MAX_BEST_SPAN days; longer ones are counted apart (`unranked`). */
export function bestDays(rows: readonly RideRow[], scope = "all", n = BEST_COUNT): BestDays {
	const known = scope === "all" || rows.some((r) => r.date.startsWith(scope));
	const inScope = entries(rows)
		.filter((e) => (scope === "all" || e.date.startsWith(scope)) && e.miles > 0)
		.map((e) => ({ ...e, days: entryDays(e) }));
	const ranked = inScope.filter((e) => e.days <= MAX_BEST_SPAN).sort((a, b) => b.miles - a.miles || a.date.localeCompare(b.date));
	const furthestDay = ranked.find((e) => e.days === 1);
	return {
		scope,
		known,
		days: ranked.slice(0, n),
		ridden: ranked.length,
		...(furthestDay ? { furthestDay } : {}),
		unranked: inScope.length - ranked.length,
	};
}

/** Everything the rides tool answers with; null when the log is empty.
 *  `best`: the best days too, since the log began ("all") or in a month. */
export function rides(rows: readonly RideRow[], args: { month?: string; weeksAgo?: number; best?: string } = {}): RidesResult | null {
	const first = rows[0];
	const last = rows.at(-1);
	if (!first || !last) return null;
	const weeksAgo = Math.max(0, Math.floor(args.weeksAgo ?? 0));
	const end = dayNumber(last.date) - 7 * weeksAgo;
	const start = end - 6;
	const week: WeekDay[] = Array.from({ length: 7 }, (_, i) => ({ date: dateOf(start + i), miles: 0, rides: 0, known: false }));
	const at = (n: number) => (n >= start && n <= end ? week[n - start] : undefined);
	if (at(dayNumber(first.date))) at(dayNumber(first.date))!.known = true;
	// Each row's riding is the change since the row before it, credited to
	// its own day (`entries`); the days between the two have no snapshot. A
	// row after the 7 days (an earlier week) only tells which of its gap's
	// days in them were days off.
	for (const e of entries(rows)) {
		const n = dayNumber(e.date);
		const prev = dayNumber(e.prev);
		if (n < start || prev > end) continue;
		const day = at(n);
		if (day) {
			day.known = true;
			day.miles += e.miles;
			day.rides += e.rides;
			// If the totals moved across a gap, the riding can't be placed,
			// so this day covers the gap (and past the 7 days, the gap's days
			// in them stay unknown).
			if (e.from) day.from = e.from;
		}
		// A gap the totals didn't move across: its days were days off.
		if (n - prev > 1 && !e.from) for (let g = prev + 1; g < n; g++) if (at(g)) at(g)!.known = true;
	}
	const hours = last.seconds / 3600;
	return {
		since: first.date,
		asOf: last.date,
		miles: last.miles,
		rides: last.rides,
		hours,
		mph: hours > 0 ? last.miles / hours : 0,
		sinceLog: { miles: Math.max(0, last.miles - first.miles), rides: Math.max(0, last.rides - first.rides) },
		week,
		weeksAgo,
		...(args.month ? { month: monthRides(rows, args.month) } : {}),
		...(args.best ? { best: bestDays(rows, args.best) } : {}),
	};
}

// THE DATA WORKER'S MONTHS -------------------------------------------------
// bike `months` (data/src/bike/tools.ts) as an RPC source, checked at the
// edge like every Data Worker answer.

export const BikeMonth = z.union([
	z.object({ month: z.string().regex(/^\d{4}-\d{2}$/), known: z.literal(false) }),
	z.object({
		/** "2026-11". */
		month: z.string().regex(/^\d{4}-\d{2}$/),
		known: z.literal(true),
		rides: z.number().int().min(0),
		miles: z.number().min(0),
		hours: z.number().min(0),
		/** The first day the figure covers, when it isn't the 1st: the log
		 *  began that month, or a missed night folds days before the 1st in. */
		from: IsoDay.optional(),
		/** The latest day read, on the latest month only (it's so far). */
		to: IsoDay.optional(),
	}),
]);
export type BikeMonth = z.infer<typeof BikeMonth>;

export const BikeMonths = z.object({
	months: z.number().int(),
	/** The latest day read (the ride log's last row), or null before the first. */
	through: IsoDay.nullable(),
	/** Calendar months, oldest first, the last through `through`. */
	series: z.array(BikeMonth),
});
export type BikeMonths = z.infer<typeof BikeMonths>;

/** bike `months({ months })`: rides, miles and hours per calendar month, up to 36. */
export const bikeMonths = defineRpc({ source: "bike", tool: "months", ttlSeconds: RPC_TTL, parse: (raw) => BikeMonths.parse(raw) });
