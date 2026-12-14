// The bike source's tool answers that /ask reads, as zod schemas: the data
// Worker's contract test (data/src/bike/bike.test.ts) parses its answers with
// them, and the /ask adapter (worker/src/sources/bike.ts) parses what it
// receives with them, so the two can't drift apart. The rules behind the
// answers are ./bike-rules.ts.

import { z } from "zod";
import { IsoDay } from "./schema";

const MonthKey = z.string().regex(/^\d{4}-\d{2}$/);
const Count = z.number().int().min(0);
const Miles = z.number().min(0);

/** bike `totals`. An empty log is zeroed, `through` and `logStart` null. */
export const BikeTotals = z.object({
	/** The latest day read. */
	through: IsoDay.nullable(),
	/** Lifetime: the whole account, riding from before the log included. */
	rides: Count,
	miles: Miles,
	hours: z.number().min(0),
	mph: z.number().min(0),
	/** The log's first day. */
	logStart: IsoDay.nullable(),
	/** The riding since logStart: the latest row less the first. */
	sinceLogStart: z.object({ rides: Count, miles: Miles }),
});
export type BikeTotals = z.infer<typeof BikeTotals>;

export const BikeMonth = z.union([
	z.object({ month: MonthKey, known: z.literal(false) }),
	z.object({
		/** "2026-11". */
		month: MonthKey,
		known: z.literal(true),
		rides: Count,
		miles: Miles,
		hours: z.number().min(0),
		/** The first day the figure covers, when it isn't the 1st: the log
		 *  began that month, or the totals moved across a gap into it. */
		from: IsoDay.optional(),
		/** The last day the figure covers, when it isn't the month's last:
		 *  the latest day read, or the totals moved across a gap after it. */
		through: IsoDay.optional(),
		/** The figure is the month (so far, for the latest): no gap on either
		 *  edge (bike-rules bikeMonth). */
		exact: z.boolean(),
	}),
]);
export type BikeMonth = z.infer<typeof BikeMonth>;

/** bike `months`. An empty log is `{ months, through: null, series: [] }`. */
export const BikeMonths = z.object({
	months: z.number().int(),
	/** The latest day read (the ride log's last row), or null before the first. */
	through: IsoDay.nullable(),
	/** Calendar months, oldest first, the last through `through`. */
	series: z.array(BikeMonth),
});
export type BikeMonths = z.infer<typeof BikeMonths>;

/** One of the 7 days (bike-rules WeekDay). */
export const WeekDay = z.object({ date: IsoDay, miles: Miles, rides: Count, known: z.boolean(), from: IsoDay.optional() });
export type WeekDay = z.infer<typeof WeekDay>;

/** bike `week({ ago })`. An empty log has no days, `from`/`through` null. */
export const BikeWeek = z.object({ ago: Count, from: IsoDay.nullable(), through: IsoDay.nullable(), days: z.array(WeekDay) });
export type BikeWeek = z.infer<typeof BikeWeek>;

/** A best-days entry (bike-rules BestDay). */
export const BestDay = z.object({ date: IsoDay, from: IsoDay.optional(), days: z.number().int().min(1), miles: Miles, rides: Count });
export type BestDay = z.infer<typeof BestDay>;

/** bike `best({ month })` (bike-rules bikeBest). */
export const BikeBest = z.object({
	scope: z.union([z.literal("all"), MonthKey]),
	known: z.boolean(),
	days: z.array(BestDay),
	ridden: Count,
	furthest: BestDay.optional(),
	unranked: Count,
});
export type BikeBest = z.infer<typeof BikeBest>;
