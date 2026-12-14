// The hevy source's tool answers that /ask reads, as zod schemas: the data
// Worker's contract test (data/src/hevy/hevy.test.ts) parses its answers with
// them, and the /ask adapter (worker/src/sources/hevy.ts) parses what it
// receives with them, so the two can't drift apart.

import { z } from "zod";
import { IsoDay } from "./schema";

export const HevyWeek = z.object({
	/** Monday and Sunday of the week. */
	from: IsoDay,
	through: IsoDay,
	/** Days of it through the answer's `through` (7 for a past week). */
	daysElapsed: z.number().int().min(0).max(7),
	daysTrained: z.number().int().min(0),
	workouts: z.number().int().min(0),
	workSets: z.number().int().min(0),
	effort: z.number(),
	/** Planned days (Tuesday to Saturday) among the days elapsed, and how many had a workout. */
	plannedDays: z.number().int().min(0),
	plannedDaysHit: z.number().int().min(0),
});
export type HevyWeek = z.infer<typeof HevyWeek>;

/** The data Worker's older answer (each week's `to`), mapped onto `through`:
 *  it deploys apart from /ask, so /ask reads both shapes until it has moved. */
const fromOld = (raw: unknown) => {
	const r = raw as { weeks?: unknown } | null;
	if (!r || !Array.isArray(r.weeks)) return raw;
	const weeks = r.weeks.map((w) => {
		if (!w || typeof w !== "object" || !("to" in w)) return w;
		const { to, ...rest } = w as Record<string, unknown>;
		return { ...rest, through: to };
	});
	return { ...r, weeks };
};

/** hevy `weeks`. An empty DB answers the same keys, `through` null. */
export const HevyWeeks = z.preprocess(
	fromOld,
	z.object({
		/** The last day counted: yesterday, Pacific (nothing says he's at the
		 *  gym today); null before the first sync. */
		through: IsoDay.nullable(),
		plan: z.string(),
		/** Calendar weeks, Monday to Sunday, oldest first. */
		weeks: z.array(HevyWeek),
	}),
);
export type HevyWeeks = z.infer<typeof HevyWeeks>;
