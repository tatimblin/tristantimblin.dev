// The data Worker's volo tool answers (data/src/volo/tools.ts). The /ask
// Worker parses them at its RPC edge (worker/src/sources/volo.ts), and the
// data Worker's contract test parses every tool's real answer with them
// (data/src/volo/volo.test.ts), so the two deploys can't drift apart
// unseen. An empty DB's answers parse too. The pure rules both sides and
// the homepage share are volo-rules.ts, kept apart so the tile doesn't
// bundle zod. No place: never a venue, league name or link.

import { z } from "zod";
import { IsoDay } from "./schema";

const Count = z.number().int().min(0);
const Result = z.enum(["W", "L", "T"]);
/** Runs scored and allowed over the games with a result, and the difference. */
const Runs = z.object({ for: Count, against: Count, diff: z.number().int() });

/** The sports a tool may be asked for. */
export const VOLO_SPORTS = ["all", "softball", "volleyball"] as const;

/** One of a season's games, as `seasons` answers it. */
export const VoloScheduled = z.object({
	date: IsoDay,
	opponent: z.string(),
	playoff: z.boolean(),
	round: z.string().optional(),
	week: z.number().int().optional(),
	/** Null: no recorded result (unplayed, unscored or postponed). */
	result: Result.nullable(),
	score: z.string().nullable(),
	for: Count.nullable(),
	against: Count.nullable(),
	/** The run differential over every game of the sport so far, this one included. */
	running: z.number().int().nullable(),
	forfeit: z.literal(true).optional(),
});
export type VoloScheduled = z.infer<typeof VoloScheduled>;

export const VoloSeason = z.object({
	/** Unique in the answer: "Early Summer 2025". */
	name: z.string(),
	season: z.string().nullable(),
	sport: z.string(),
	started: IsoDay,
	status: z.string(),
	team: z.string(),
	/** The league table's record; null before a result. */
	record: z.object({ wins: Count, losses: Count, ties: Count }).nullable(),
	/** Where it ended after the playoffs (`final`), else the live table position. */
	finish: z.object({ place: z.number().int().min(1), of: Count, final: z.boolean() }).nullable(),
	/** The regular-season rank, when the finish differs from it. */
	tableRank: z.number().int().optional(),
	seed: z.number().int().nullable(),
	champion: z.boolean(),
	games: Count,
	decided: Count,
	runs: Runs.nullable(),
	/** In the order played. */
	schedule: z.array(VoloScheduled),
});
export type VoloSeason = z.infer<typeof VoloSeason>;

/** `seasons({ sport })`: newest first, and the totals over every game with a result. */
export const VoloSeasons = z.object({
	through: IsoDay.nullable(),
	sport: z.enum(VOLO_SPORTS),
	seasons: z.array(VoloSeason),
	overall: z.object({ wins: Count, losses: Count, ties: Count, runs: Runs }),
	unscored: Count,
});
export type VoloSeasons = z.infer<typeof VoloSeasons>;

const Game = z.object({
	date: IsoDay,
	season: z.string().nullable(),
	sport: z.string(),
	opponent: z.string(),
	playoff: z.boolean(),
	round: z.string().optional(),
	week: z.number().int().optional(),
	forfeit: z.literal(true).optional(),
});

/** `recent({ limit, sport })`: the games already played, newest first. */
export const VoloRecent = z.object({
	through: IsoDay.nullable(),
	games: z.array(Game.extend({ result: Result.nullable(), score: z.string().nullable() })),
});
export type VoloRecent = z.infer<typeof VoloRecent>;

/** `next({ sport })`: the next fixture's day and kick-off, or null. */
export const VoloNext = z.object({
	through: IsoDay.nullable(),
	game: Game.extend({ time: z.string().min(1), timezone: z.string().min(1) }).nullable(),
});
export type VoloNext = z.infer<typeof VoloNext>;
