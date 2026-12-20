// The hevy source's tool answers that /ask reads, as zod schemas: the data
// Worker's contract test (data/src/hevy/hevy.test.ts) parses its answers with
// them, and the /ask adapter (worker/src/sources/hevy.ts) parses what it
// receives with them, so the two can't drift apart.

import { z } from "zod";
import { IsoDay } from "./schema";
import { addDays } from "./time";

/** His training plan, the one definition (the homepage card, the tools,
 *  /chat): Tuesday to Saturday, by getUTCDay() of a "YYYY-MM-DD" day.
 *  Sunday and Monday are rest: training then is never a hit, resting never a miss. */
export const PLAN_DAYS: readonly number[] = [2, 3, 4, 5, 6];
export const PLAN = "Tuesday to Saturday";
/** 0 (Sunday) to 6 (Saturday) of a "YYYY-MM-DD" day. */
export const weekdayOf = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay();
/** Whether a "YYYY-MM-DD" day is a planned one. */
export const isPlanned = (day: string) => PLAN_DAYS.includes(weekdayOf(day));
/** The first planned day after a "YYYY-MM-DD" day, wrapping past the
 *  weekend: Thursday's is Friday, Saturday's (and Sunday's, Monday's) is
 *  Tuesday. "What's next at the gym" is asked by weekday, never by a
 *  workout's title: his Hevy titles are routine names ("Mon · Lower A") that
 *  don't follow the days he trains them. */
export function nextPlanned(day: string): string {
	for (let n = 1; n <= 7; n++) if (isPlanned(addDays(day, n))) return addDays(day, n);
	throw new Error("the plan has no days");
}

/** hevy `muscles`: work sets by Hevy muscle group over the last `days` days
 *  (primary in full, secondaries half), each with its share of the whole. */
export const HevyMuscles = z.object({
	/** The window's first and last days; null before the first sync. */
	from: IsoDay.nullable(),
	through: IsoDay.nullable(),
	groups: z.array(z.object({ group: z.string(), sets: z.number().min(0), percent: z.number().int().min(0).max(100) })),
});
export type HevyMuscles = z.infer<typeof HevyMuscles>;

/** hevy `session`: one workout, `ago` back from the newest (today's
 *  included; with `weekday`, the newest on that weekday), else null. */
export const HevySession = z.object({
	session: z
		.object({
			day: IsoDay,
			/** The workout's own title in Hevy ("Leg day"); null when it has none. */
			title: z.string().nullable(),
			/** Minutes since it ended, for the hour after; else null. */
			endedMinutesAgo: z.number().int().min(0).nullable(),
			minutes: z.number().int().min(0),
			exercises: z.number().int().min(0),
			workSets: z.number().int().min(0),
			/** Total lifted, whole lb: weight × reps over the work sets with a
			 *  weight; bodyweight and duration sets add nothing. */
			volume: z.number().int().min(0),
			/** Work sets by Hevy muscle group, most first: primary in full,
			 *  secondaries half; role is the group's strongest credit in it. */
			groups: z.array(z.object({ group: z.string(), sets: z.number(), role: z.enum(["primary", "secondary"]) })),
			/** Exercise names (Hevy titles) and their work sets, in order. */
			lifts: z.array(z.object({ name: z.string(), sets: z.number().int().min(0) })),
			/** A lift it set a new all-time best estimated max on (the biggest
			 *  gain), in whole lb, over the best before it; else null. */
			best: z.object({ name: z.string(), max: z.number().int(), previous: z.number().int() }).nullable(),
		})
		.nullable(),
});
export type HevySession = z.infer<typeof HevySession>;

/** hevy `lately`: how the gym is going, the last few calendar weeks. */
export const HevyLately = z.object({
	/** Today, Pacific; null before the first sync. */
	through: IsoDay.nullable(),
	weeks: z.number().int().min(1),
	/** The figure as the homepage lights it today (muscleHeat, its three
	 *  steps: 1 hot, 0.55 warm, 0.25 cooling), hottest first. */
	groups: z.array(z.object({ group: z.string(), level: z.union([z.literal(1), z.literal(0.55), z.literal(0.25)]) })),
	/** Every day of the weeks, Monday to Sunday, oldest first, through this
	 *  Sunday: planned (Tuesday to Saturday), trained (never a day after today). */
	days: z.array(z.object({ day: IsoDay, planned: z.boolean(), trained: z.boolean() })),
	/** Planned days through yesterday (and today once trained), and how many had a workout. */
	plannedDays: z.number().int().min(0),
	plannedDaysHit: z.number().int().min(0),
	/** Whole weeks running back from last week with every planned day hit. */
	weeksOnPlan: z.number().int().min(0),
	/** The newest new all-time best estimated max in the last 14 days, in
	 *  whole lb, over the best before it; null when none. */
	record: z.object({ name: z.string(), max: z.number().int(), previous: z.number().int(), day: IsoDay }).nullable(),
});
export type HevyLately = z.infer<typeof HevyLately>;

/** hevy `progress`: weighted lifts' weekly estimated max, in whole lb. */
export const HevyProgress = z.object({
	/** Monday of the first week, and the last day (today if trained, else
	 *  yesterday); null before the first sync. */
	from: IsoDay.nullable(),
	through: IsoDay.nullable(),
	exercises: z.array(
		z.object({
			/** Hevy's title. */
			name: z.string(),
			/** Hevy muscle groups. */
			primary: z.string(),
			secondary: z.array(z.string()),
			unit: z.literal("lb"),
			/** Mondays with a set, oldest first: the week's best Epley estimated max. */
			weeks: z.array(z.object({ from: IsoDay, max: z.number().int() })),
			/** The set with the best estimated max in the window. */
			best: z.object({ weight: z.number().int(), reps: z.number().int().min(1), day: IsoDay }),
			/** Last week's max less the first's. */
			gain: z.number().int(),
		}),
	),
	/** The asked name, when it matched no exercise. */
	unknown: z.string().optional(),
});
export type HevyProgress = z.infer<typeof HevyProgress>;

// The figure's groups and layers, zod-free so the browser can take them
// alone: ./hevy-figure.ts.
export { FIGURE_GROUPS, GROUP_LAYERS, groupName, LAYERS, type Layer } from "./hevy-figure";
