// The data Worker's github tool answers (data/src/github/tools.ts), as zod
// schemas: the /ask Worker parses them at its edge (worker/src/sources/github.ts)
// and the data Worker's contract test parses the real tools' answers with
// them (data/src/github/github.test.ts). The empty answer parses too.

import { z } from "zod";
import { IsoDay } from "./schema";

/** github `contributions({ days })`. Nothing stored: the same keys, `from`
 *  and `through` null. */
export const GithubContributions = z.object({
	/** The span counted: `days` days through the last day stored (the
	 *  nightly read, so today barely begun). */
	from: IsoDay.nullable(),
	through: IsoDay.nullable(),
	/** The contribution calendar's count, private repositories included. */
	contributions: z.number().int().min(0),
	/** Days with any contribution. */
	active: z.number().int().min(0),
	busiest: z.object({ date: IsoDay, contributions: z.number().int().min(0) }).nullable(),
	/** Commits to repositories it knows, and the top five by language and by public project. */
	commits: z.number().int().min(0),
	languages: z.array(z.object({ language: z.string(), commits: z.number().int().min(0) })),
	projects: z.array(z.object({ name: z.string(), url: z.string().nullable(), commits: z.number().int().min(0) })),
});
export type GithubContributions = z.infer<typeof GithubContributions>;

const Run = z.object({ days: z.number().int().min(1), from: IsoDay, through: IsoDay });

/** github `streaks()`: over every day stored. */
export const GithubStreaks = z.object({
	from: IsoDay.nullable(),
	through: IsoDay.nullable(),
	active: z.number().int().min(0),
	contributions: z.number().int().min(0),
	/** `{ days: 0 }` when no run is live. */
	current: z.union([Run, z.object({ days: z.literal(0) })]),
	longest: Run.nullable(),
});

/** github `stars({ limit })`: his own public, non-fork repositories. */
export const GithubStars = z.object({
	stars: z.number().int().min(0),
	repos: z.number().int().min(0),
	top: z.array(z.object({ name: z.string(), url: z.string(), language: z.string().nullable(), stars: z.number().int().min(0) })),
});

/** github `upstream({ limit })`: pull requests to other people's public repositories. */
export const GithubUpstream = z.object({
	pulls: z.array(z.object({ date: IsoDay, repo: z.string(), number: z.number().int(), url: z.string() })),
});
