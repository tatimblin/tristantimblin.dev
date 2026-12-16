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

/** hevy `weeks`. An empty DB answers the same keys, `through` null, no weeks. */
export const HevyWeeks = z.object({
	/** The last day counted: yesterday, Pacific (nothing says he's at the
	 *  gym today); null before the first sync. */
	through: IsoDay.nullable(),
	plan: z.string(),
	/** Calendar weeks, Monday to Sunday, oldest first; none before the first sync. */
	weeks: z.array(HevyWeek),
});
export type HevyWeeks = z.infer<typeof HevyWeeks>;

/** hevy `latest`: the newest workout for the hour after it ends, else null. */
export const HevyLatest = z.object({
	workout: z
		.object({
			endedMinutesAgo: z.number().int().min(0),
			minutes: z.number().int().min(0),
			exercises: z.number().int().min(0),
			workSets: z.number().int().min(0),
			/** Work sets by Hevy muscle group, most first: primary in full, secondaries half. */
			groups: z.array(z.object({ group: z.string(), sets: z.number() })),
		})
		.nullable(),
});
export type HevyLatest = z.infer<typeof HevyLatest>;

/** hevy `session`: one workout, `ago` back from the newest (today's
 *  included), else null. */
export const HevySession = z.object({
	session: z
		.object({
			day: IsoDay,
			/** Minutes since it ended, for the hour after (as `latest`); else null. */
			endedMinutesAgo: z.number().int().min(0).nullable(),
			minutes: z.number().int().min(0),
			exercises: z.number().int().min(0),
			workSets: z.number().int().min(0),
			/** Work sets by Hevy muscle group, most first, as `latest`; role is
			 *  the group's strongest credit in it. */
			groups: z.array(z.object({ group: z.string(), sets: z.number(), role: z.enum(["primary", "secondary"]) })),
			/** Exercise names (Hevy titles) and their work sets, in order. */
			lifts: z.array(z.object({ name: z.string(), sets: z.number().int().min(0) })),
		})
		.nullable(),
});
export type HevySession = z.infer<typeof HevySession>;

/** hevy `sore`: the groups worked in the last `days` days through today. */
export const HevySore = z.object({
	/** Today, Pacific; null before the first sync. */
	through: IsoDay.nullable(),
	days: z.number().int().min(1),
	/** Each group's most recent day in the window and that day's work sets, newest first. */
	groups: z.array(z.object({ group: z.string(), day: IsoDay, sets: z.number() })),
	/** Last calendar week's planned days and how many had a workout (as `weeks`). */
	lastWeek: z.object({ plannedDays: z.number().int().min(0), plannedDaysHit: z.number().int().min(0) }).nullable(),
});
export type HevySore = z.infer<typeof HevySore>;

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

// The Hevy groups the card's figure can show (src/widgets/hevy/hevy.ts
// GROUP_LAYERS, whose test holds the two together); the data Worker
// publishes heat for these only (data/src/hevy/rules.ts). Forearms, lower back,
// full body and cardio have no layer, so their heat is not published.
// Abdominals light the obliques too; the card copies them, so there is no
// obliques group here.
export const FIGURE_GROUPS = [
	"shoulders",
	"chest",
	"biceps",
	"triceps",
	"lats",
	"upper_back",
	"traps",
	"abdominals",
	"quadriceps",
	"hamstrings",
	"glutes",
	"calves",
];
