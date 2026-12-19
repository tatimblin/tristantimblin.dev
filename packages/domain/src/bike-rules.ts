// The ride log's rules: the data Worker's bike tools (data/src/bike/tools.ts)
// are these over bike_daily, and /ask's stand-in Data Worker
// (worker/test-support/data-stub.ts) runs the same ones over a CSV, so a
// figure means the same thing wherever it's computed. The homepage card
// reads the CSV with parseRides. No zod: pure.

import { addDays, monthEnd, prevMonth } from "./time";

/** A day of the ride log: the LIFETIME totals at that day's snapshot, so
 *  riding between two days is the difference between their rows. */
export interface LogDay {
	date: string;
	rides: number;
	miles: number;
	seconds: number;
}

/** src/2026/data/bike-stats.csv (`date,rides,distance,duration`), header and
 *  all, into rows sorted by date. Bad lines are skipped. */
export function parseRides(text: string): LogDay[] {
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

const round = (n: number) => Math.round(n * 10) / 10;
const dayNumber = (date: string) => Date.parse(date + "T00:00:00Z") / 864e5;
const dateOf = (n: number) => new Date(n * 864e5).toISOString().slice(0, 10);

// TOTALS ---------------------------------------------------------------------

/** Lifetime totals as of the latest day, and the riding since the log's
 *  first day (`logStart`): the totals include riding from before it. An
 *  empty log answers the same keys, zeroed, `through` and `logStart` null. */
export function bikeTotals(rows: readonly LogDay[]) {
	const first = rows[0];
	const last = rows.at(-1);
	if (!first || !last) return { through: null, rides: 0, miles: 0, hours: 0, mph: 0, logStart: null, sinceLogStart: { rides: 0, miles: 0 } };
	const hours = last.seconds / 3600;
	return {
		through: last.date,
		rides: last.rides,
		miles: round(last.miles),
		hours: round(hours),
		mph: hours > 0 ? round(last.miles / hours) : 0,
		logStart: first.date,
		sinceLogStart: { rides: Math.max(0, last.rides - first.rides), miles: round(Math.max(0, last.miles - first.miles)) },
	};
}

// MONTHS ---------------------------------------------------------------------

/** Riding in one month ("2026-11"): the month's last row less the last row
 *  before it (`base`; the month's first when the log began in it). The log
 *  can miss nights, so that isn't always the month: `from` names the first
 *  day the figure covers when it isn't the 1st (the log began that month,
 *  named even on a 1st, or the totals moved across a gap into it), and
 *  `through` the last when it isn't the month's last (the latest day read,
 *  or the totals moved across a gap after it, which the next month counts).
 *  A gap the totals didn't move across is days off and leaves the edge
 *  alone. Null when the log has no row in the month. */
function monthSpan(rows: readonly LogDay[], key: string): { last: LogDay; base: LogDay; from?: string; through?: string } | null {
	const inMonth = rows.filter((r) => r.date.startsWith(key));
	const first = inMonth[0];
	const last = inMonth.at(-1);
	if (!first || !last) return null;
	const same = (a: LogDay, b: LogDay) => a.rides === b.rides && a.miles === b.miles;
	const before = rows.filter((r) => r.date < key).at(-1);
	const after = rows.find((r) => r.date > last.date);
	const next = before && addDays(before.date, 1);
	const from = !before ? first.date : next !== `${key}-01` && !same(before, first) ? next : undefined;
	const through = last.date === monthEnd(key) || (after && same(last, after)) ? undefined : last.date;
	return { last, base: before ?? first, ...(from ? { from } : {}), ...(through ? { through } : {}) };
}

export type BikeMonth =
	| { month: string; known: false }
	| { month: string; known: true; rides: number; miles: number; hours: number; from?: string; through?: string; exact: boolean };

/** One month's riding (see monthSpan). `exact`: no gap on either edge, so
 *  the figure is the month, or for the month the log is still in, the
 *  month so far (`through` its latest day). */
export function bikeMonth(rows: readonly LogDay[], key: string): BikeMonth {
	const span = monthSpan(rows, key);
	if (!span) return { month: key, known: false };
	const { last, base, from, through } = span;
	return {
		month: key,
		known: true,
		rides: Math.max(0, last.rides - base.rides),
		miles: round(Math.max(0, last.miles - base.miles)),
		hours: round(Math.max(0, last.seconds - base.seconds) / 3600),
		...(from ? { from } : {}),
		...(through ? { through } : {}),
		exact: !from && (!through || through === rows.at(-1)!.date),
	};
}

/** The last `count` calendar months through the latest day, oldest first. */
export function bikeMonths(rows: readonly LogDay[], count: number) {
	const last = rows.at(-1);
	if (!last) return { months: count, through: null, series: [] };
	const keys = [last.date.slice(0, 7)];
	while (keys.length < count) keys.unshift(prevMonth(keys[0]!));
	return { months: count, through: last.date, series: keys.map((key) => bikeMonth(rows, key)) };
}

// DAYS -----------------------------------------------------------------------

/** One snapshot's riding: the change since the snapshot before it
 *  (`prev`), credited to its own day. Across a gap the totals moved over,
 *  it covers every day from `from` through `date`, since the riding can't
 *  be split by day; a gap they didn't move across was days off. */
interface Entry {
	date: string;
	prev: string;
	miles: number;
	rides: number;
	from?: string;
}

/** Each snapshot's riding but the first's (see `Entry`), oldest first. */
function entries(rows: readonly LogDay[]): Entry[] {
	return rows.slice(1).map((row, i) => {
		const before = rows[i]!;
		const miles = Math.max(0, row.miles - before.miles);
		const rides = Math.max(0, row.rides - before.rides);
		const gap = dayNumber(row.date) - dayNumber(before.date) > 1;
		return { date: row.date, prev: before.date, miles, rides, ...(gap && (miles > 0 || rides > 0) ? { from: dateOf(dayNumber(before.date) + 1) } : {}) };
	});
}

/** One of 7 days. The log is a snapshot a night, and a night can go
 *  missing (the job failed), so a day with no snapshot is not a day off:
 *  the next snapshot's riding covers it too.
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

/** Seven days, oldest first: the log's last 7, or with `ago` the 7 before
 *  those, and so on. An empty log has no days, `from` and `through` null. */
export function bikeWeek(rows: readonly LogDay[], ago: number) {
	const first = rows[0];
	const last = rows.at(-1);
	if (!first || !last) return { ago, from: null, through: null, days: [] };
	const end = dayNumber(last.date) - 7 * ago;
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
	return { ago, from: dateOf(start), through: dateOf(end), days: week };
}

/** The longest span of days the best days rank: a missed night or a few,
 *  up to a week. A longer gap's riding is weeks of it, not a day's. */
export const MAX_BEST_SPAN = 7;

/** How many entries the best days keep. */
const BEST_COUNT = 5;

/** A best-days entry: a day, or a span (`from`, `days` > 1) of days the
 *  log missed counted together; never one ride's. */
export interface BestDay {
	date: string;
	from?: string;
	days: number;
	miles: number;
	rides: number;
}

/** The days with the most miles since the log began ("all") or in a month
 *  (the entries whose last day is in it, as a month's figure counts a span
 *  across its 1st). A span of missed nights ranks, flagged, up to
 *  MAX_BEST_SPAN days; longer ones are counted apart (`unranked`).
 *  - `known`: false when the log has nothing for the month (before it
 *    starts, or no snapshot in it); true for "all".
 *  - `days`: the top entries, most miles first (the earlier on a tie).
 *  - `ridden`: the entries with riding in the scope that rank.
 *  - `furthest`: the single day (not a span) with the most miles, if any. */
export function bikeBest(rows: readonly LogDay[], scope: string) {
	const known = scope === "all" || rows.some((r) => r.date.startsWith(scope));
	const inScope = entries(rows)
		.filter((e) => (scope === "all" || e.date.startsWith(scope)) && e.miles > 0)
		.map(({ date, from, miles, rides }): BestDay => ({ date, ...(from ? { from } : {}), days: from ? dayNumber(date) - dayNumber(from) + 1 : 1, miles, rides }));
	const ranked = inScope.filter((e) => e.days <= MAX_BEST_SPAN).sort((a, b) => b.miles - a.miles || a.date.localeCompare(b.date));
	const furthest = ranked.find((e) => e.days === 1);
	return {
		scope,
		known,
		days: ranked.slice(0, BEST_COUNT),
		ridden: ranked.length,
		...(furthest ? { furthest } : {}),
		unranked: inScope.length - ranked.length,
	};
}
