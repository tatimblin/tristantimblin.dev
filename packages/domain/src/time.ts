/** Days and months as the site counts them. A day is a "YYYY-MM-DD" string
 *  and a month a "YYYY-MM" key; the arithmetic runs in UTC so a DST change
 *  never moves a date. Only "today" depends on a zone: the sources' days are
 *  Pacific. */

export const TIME_ZONE = "America/Los_Angeles";

const DAY_MS = 864e5;

// en-CA formats as YYYY-MM-DD. One formatter for every call: hevy's rules
// run it for every workout on every one of a chart's days.
const LOCAL_DATE = new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" });

/** The Pacific date of `now` (a Date, or an ISO instant), "YYYY-MM-DD". */
export const localDate = (now: Date | string = new Date()) => LOCAL_DATE.format(typeof now === "string" ? new Date(now) : now);

/** The date `n` days after `date` (before it, for a negative `n`). */
export const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

/** The Monday of a date's week. */
export const mondayOf = (date: string) => addDays(date, -((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7));

/** The last day of a month: "2026-02" → "2026-02-28". */
export const monthEnd = (key: string) => {
	const [y, m] = key.split("-").map(Number) as [number, number];
	return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};

/** The month before: "2026-01" → "2025-12". */
export const prevMonth = (key: string) => {
	const [y, m] = key.split("-").map(Number) as [number, number];
	return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
};

/** The periods a tool may name: one vocabulary for every tool that takes a
 *  window, each answering the few it can. */
export const PERIODS = ["today", "this_week", "last_week", "last_7_days", "last_30_days", "this_month", "last_month", "this_year", "last_year", "all_time"] as const;
export type Period = (typeof PERIODS)[number];

/** Each period as a card or a sentence names it. */
export const PERIOD_LABEL: Record<Period, string> = {
	today: "today",
	this_week: "this week",
	last_week: "last week",
	last_7_days: "the last 7 days",
	last_30_days: "the last 30 days",
	this_month: "this month",
	last_month: "last month",
	this_year: "this year",
	last_year: "last year",
	all_time: "all time",
};

/** A calendar month as a tool takes one: "2026-10". */
export const isMonth = (s: string) => /^\d{4}-(?:0[1-9]|1[0-2])$/.test(s);

/** The days a period covers, both ends counted. Calendar periods count
 *  from `today`; rolling ones back from `end`, the last day a source has
 *  (today, by default). All time has no first day: `from` is null. */
export function periodRange(period: Period, today: string, o: { end?: string } = {}): { from: string | null; to: string } {
	const end = o.end ?? today;
	const year = Number(today.slice(0, 4));
	switch (period) {
		case "today":
			return { from: today, to: today };
		case "this_week":
		case "last_week": {
			const monday = addDays(mondayOf(today), period === "last_week" ? -7 : 0);
			return { from: monday, to: addDays(monday, 6) };
		}
		case "last_7_days":
		case "last_30_days":
			return { from: addDays(end, period === "last_7_days" ? -6 : -29), to: end };
		case "this_month":
		case "last_month": {
			const key = period === "this_month" ? today.slice(0, 7) : prevMonth(today.slice(0, 7));
			return { from: `${key}-01`, to: monthEnd(key) };
		}
		case "this_year":
		case "last_year": {
			const y = period === "this_year" ? year : year - 1;
			return { from: `${y}-01-01`, to: `${y}-12-31` };
		}
		case "all_time":
			return { from: null, to: end };
	}
}
