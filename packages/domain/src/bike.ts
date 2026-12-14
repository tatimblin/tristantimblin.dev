// The bike source's tool answers that /ask reads, as zod schemas: the data
// Worker's contract test (data/src/bike/bike.test.ts) parses its answers with
// them, and the /ask adapter (worker/src/sources/bike.ts) parses what it
// receives with them, so the two can't drift apart.

import { z } from "zod";
import { IsoDay } from "./schema";

const MonthKey = z.string().regex(/^\d{4}-\d{2}$/);

export const BikeMonth = z.union([
	z.object({ month: MonthKey, known: z.literal(false) }),
	z.object({
		/** "2026-11". */
		month: MonthKey,
		known: z.literal(true),
		rides: z.number().int().min(0),
		miles: z.number().min(0),
		hours: z.number().min(0),
		/** The first day the figure covers, when it isn't the 1st: the log
		 *  began that month, or the totals moved across a gap into it. */
		from: IsoDay.optional(),
		/** The last day the figure covers, when it isn't the month's last:
		 *  the latest day read, or the totals moved across a gap after it. */
		to: IsoDay.optional(),
		/** The figure is the month (so far, for the latest): no gap on either
		 *  edge, as the data Worker decides it (data/src/bike/tools.ts).
		 *  Optional while a data Worker that doesn't send it may still answer:
		 *  then /ask takes a month with no `from` as exact. */
		exact: z.boolean().optional(),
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
