// The Data Worker's tools (data/, `tristantimblin-data`) as RPC sources
// (core/source.ts), each with a zod schema for what it answers: the Data
// Worker is its own deploy, so its shapes are checked at the edge, and a
// field it drops fails the call (the capability says it can't reach it)
// rather than a card. The tools themselves live in data/src/<source>/tools.ts;
// this file only names them and reads their answers.
//
// Every Data Worker tool is public: aggregates, public repositories by name,
// a private one never named (data/README.md).

import { z } from "zod";
import { defineRpc } from "../core/source";

const IsoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Answers are reused for five minutes: the jobs behind them run hourly
 *  (music) or daily (hevy, github). */
const TTL = 300;

// HEVY ---------------------------------------------------------------------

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

export const HevyWeeks = z.object({
	/** The last day counted: yesterday, Pacific (nothing says he's at the gym today). */
	through: IsoDay,
	plan: z.string(),
	/** Calendar weeks, Monday to Sunday, oldest first. */
	weeks: z.array(HevyWeek),
});
export type HevyWeeks = z.infer<typeof HevyWeeks>;

/** hevy `weeks({ weeks })`: up to 26 calendar weeks through yesterday. */
export const hevyWeeks = defineRpc({ source: "hevy", tool: "weeks", ttlSeconds: TTL, parse: (raw) => HevyWeeks.parse(raw) });
