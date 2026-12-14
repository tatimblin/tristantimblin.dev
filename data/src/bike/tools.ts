// The bike tools: narrow reads for the chat and the MCP server. Public, so
// aggregates only: lifetime totals and months from bike_daily, and from
// bike_rides (private: stations) only a ride's day, length and bike type.

import { addDays, localDate, monthEnd } from "@whois/domain/time";
import type { DB } from "../db";
import { wholeNumber } from "../source";

const round = (n: number, places = 1) => Math.round(n * 10 ** places) / 10 ** places;

interface Day {
	date: string;
	rides: number;
	distance: number;
	duration: number;
}

const days = async (db: DB) =>
	(await db.prepare("SELECT date, rides, distance, duration FROM bike_daily ORDER BY date").all<Day>()).results;

/** Lifetime totals as of the latest day read, and how much of it the log
 *  covers. An empty log answers the same keys, zeroed, `through: null`. */
export async function bikeTotals(db: DB) {
	const rows = await days(db);
	const first = rows[0];
	const last = rows.at(-1);
	if (!first || !last) return { through: null, rides: 0, miles: 0, hours: 0, mph: 0, logSince: null, sinceLog: { rides: 0, miles: 0 } };
	const hours = last.duration / 3600;
	return {
		through: last.date,
		rides: last.rides,
		miles: round(last.distance),
		hours: round(hours),
		mph: hours > 0 ? round(last.distance / hours) : 0,
		/** The totals above include riding from before the log's first day. */
		logSince: first.date,
		sinceLog: { rides: last.rides - first.rides, miles: round(last.distance - first.distance) },
	};
}

const monthKey = (y: number, m: number) => `${y}-${String(m).padStart(2, "0")}`;

/** Riding per calendar month, the last N through the latest day read: the
 *  month's last row less the last row before it. The log can miss nights,
 *  so that isn't always the month: `from` names the first day the figure
 *  covers when it isn't the 1st (the log began that month, named even on a
 *  1st, or the totals moved across a gap into it), and `to` the last when it
 *  isn't the month's last (the latest day read, or the totals moved across a
 *  gap after it, which the next month counts). A gap the totals didn't move
 *  across is days off and leaves the edge alone. `exact`: no gap on either
 *  edge, the month (so far, for the latest) as it was. This is the one rule;
 *  /ask's rides (worker/src/sources/bike.ts, monthRides) is held to it. */
export async function bikeMonths(db: DB, input: { months?: unknown }) {
	const count = wholeNumber(input.months, "months", { max: 36, dflt: 12 });
	const rows = await days(db);
	const last = rows.at(-1);
	if (!last) return { months: count, through: null, series: [] };
	let [y, m] = last.date.split("-").map(Number) as [number, number];
	const keys: string[] = [];
	for (let i = 0; i < count; i++) {
		keys.unshift(monthKey(y, m));
		if (--m === 0) [y, m] = [y - 1, 12];
	}
	const same = (a: Day, b: Day) => a.rides === b.rides && a.distance === b.distance;
	const series = keys.map((key) => {
		const inMonth = rows.filter((r) => r.date.startsWith(key));
		const first = inMonth[0];
		const end = inMonth.at(-1);
		if (!first || !end) return { month: key, known: false as const };
		const before = rows.filter((r) => r.date < key).at(-1);
		const after = rows.find((r) => r.date > end.date);
		const next = before && addDays(before.date, 1);
		const from = !before ? first.date : next !== `${key}-01` && !same(before, first) ? next : undefined;
		const to = end.date === monthEnd(key) || (after && same(end, after)) ? undefined : end.date;
		const base = before ?? first;
		return {
			month: key,
			known: true as const,
			rides: Math.max(0, end.rides - base.rides),
			miles: round(Math.max(0, end.distance - base.distance)),
			hours: round(Math.max(0, end.duration - base.duration) / 3600),
			...(from ? { from } : {}),
			...(to ? { to } : {}),
			exact: !from && (!to || to === last.date),
		};
	});
	return { months: count, through: last.date, series };
}

/** The longest ride by distance. Rides aren't collected yet (bike_rides is
 *  empty until the ride-history query is known), and until then this says so
 *  in `note`, with the same keys null. */
export async function bikeLongest(db: DB) {
	const r = await db
		.prepare("SELECT started_at, duration, distance, bike_type FROM bike_rides WHERE distance IS NOT NULL ORDER BY distance DESC, started_at LIMIT 1")
		.first<{ started_at: number; duration: number | null; distance: number; bike_type: string | null }>();
	if (!r) {
		const note = "Not available yet: only lifetime totals are collected, not individual rides.";
		return { available: false, date: null, miles: null, minutes: null, bikeType: null, note };
	}
	return {
		available: true,
		// The day only, Pacific: never the time or the stations.
		date: localDate(new Date(r.started_at * 1000)),
		miles: round(r.distance),
		minutes: r.duration !== null ? Math.round(r.duration / 60) : null,
		bikeType: r.bike_type || null,
		note: null,
	};
}
