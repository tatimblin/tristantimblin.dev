// The hevy source's tool answers that /ask reads, as zod schemas: the data
// Worker's contract test (data/src/hevy/hevy.test.ts) parses its answers with
// them, and the /ask adapter (worker/src/sources/hevy.ts) parses what it
// receives with them, so the two can't drift apart.

import { z } from "zod";

const IsoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const HevyWeek = z.object({
	/** Monday and Sunday of the week. */
	from: IsoDay,
	to: IsoDay,
	/** Days of it through `through` (7 for a past week). */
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

/** hevy `weeks`. An empty DB answers the same weeks, every count 0. */
export const HevyWeeks = z.object({
	/** The last day counted: yesterday, Pacific (nothing says he's at the gym today). */
	through: IsoDay,
	plan: z.string(),
	/** Calendar weeks, Monday to Sunday, oldest first. */
	weeks: z.array(HevyWeek),
});
export type HevyWeeks = z.infer<typeof HevyWeeks>;
