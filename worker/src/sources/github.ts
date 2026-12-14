// The Data Worker's github tools (data/src/github/tools.ts) as RPC sources
// (core/source.ts), with a zod schema for what each answers: the Data Worker
// is its own deploy, so its shapes are checked at the edge, and a field it
// drops fails the call (the capability says it can't reach it) rather than
// a card.

import { z } from "zod";
import { defineRpc, IsoDay, RPC_TTL } from "../core/source";

export const GithubContributions = z.object({
	/** The span counted: `days` days through the last day stored (the
	 *  nightly read, so today barely begun). Missing when nothing is stored. */
	from: IsoDay.optional(),
	to: IsoDay.optional(),
	/** The contribution calendar's count, private repositories included. */
	contributions: z.number().int().min(0),
	activeDays: z.number().int().min(0).optional(),
	busiestDay: z.object({ date: IsoDay, contributions: z.number().int().min(0) }).nullable().optional(),
});
export type GithubContributions = z.infer<typeof GithubContributions>;

/** github `contributions({ days })`: the calendar over the last `days` days
 *  (up to 730) through the last day stored. Only the fields read here are
 *  checked; the languages and projects pass through unread. */
export const githubContributions = defineRpc({ source: "github", tool: "contributions", ttlSeconds: RPC_TTL, parse: (raw) => GithubContributions.parse(raw) });
