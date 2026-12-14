// The ride log's one month rule, shared by the data Worker's bike.months
// (data/src/bike/tools.ts) and /ask's rides (worker/src/sources/bike.ts
// monthRides), so the two can't disagree about a month. No zod: pure.

import { addDays, monthEnd } from "./time";

/** A day of the ride log: the lifetime totals at that day's snapshot. */
export interface LogDay {
	date: string;
	rides: number;
	miles: number;
}

/** Riding in one month ("2026-11"): the month's last row less the last row
 *  before it (`base`; the month's first when the log began in it). The log
 *  can miss nights, so that isn't always the month: `from` names the first
 *  day the figure covers when it isn't the 1st (the log began that month,
 *  named even on a 1st, or the totals moved across a gap into it), and `to`
 *  the last when it isn't the month's last (the latest day read, or the
 *  totals moved across a gap after it, which the next month counts). A gap
 *  the totals didn't move across is days off and leaves the edge alone.
 *  Null when the log has no row in the month. */
export function monthSpan<R extends LogDay>(rows: readonly R[], key: string): { last: R; base: R; from?: string; to?: string } | null {
	const inMonth = rows.filter((r) => r.date.startsWith(key));
	const first = inMonth[0];
	const last = inMonth.at(-1);
	if (!first || !last) return null;
	const same = (a: R, b: R) => a.rides === b.rides && a.miles === b.miles;
	const before = rows.filter((r) => r.date < key).at(-1);
	const after = rows.find((r) => r.date > last.date);
	const next = before && addDays(before.date, 1);
	const from = !before ? first.date : next !== `${key}-01` && !same(before, first) ? next : undefined;
	const to = last.date === monthEnd(key) || (after && same(last, after)) ? undefined : last.date;
	return { last, base: before ?? first, ...(from ? { from } : {}), ...(to ? { to } : {}) };
}
