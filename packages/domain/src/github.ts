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

export type GithubStreaks = z.infer<typeof GithubStreaks>;

/** github `days({ days })`: the calendar day by day, oldest first, every
 *  day through the last stored (today, barely begun). Nothing stored: the
 *  same keys, `through` null, no days. */
export const GithubDays = z.object({
	from: IsoDay.nullable(),
	through: IsoDay.nullable(),
	/** The calendar's count, private repositories included. */
	days: z.array(z.object({ date: IsoDay, count: z.number().int().min(0) })),
});
export type GithubDays = z.infer<typeof GithubDays>;

/** github `projects({ days, limit })`: PUBLIC repositories only, by days
 *  with a commit. A private one is never named nor counted. */
export const GithubProjects = z.object({
	from: IsoDay.nullable(),
	through: IsoDay.nullable(),
	projects: z.array(
		z.object({
			/** owner/name. */
			name: z.string(),
			url: z.string(),
			/** Days with a commit to it. */
			days: z.number().int().min(1),
			commits: z.number().int().min(0),
			/** Its latest day with a commit. */
			last: IsoDay,
		}),
	),
});
export type GithubProjects = z.infer<typeof GithubProjects>;

/** github `languages({ days })`: commits to PUBLIC repositories by their
 *  language; `commits` those with one, the top five. */
export const GithubLanguages = z.object({
	from: IsoDay.nullable(),
	through: IsoDay.nullable(),
	commits: z.number().int().min(0),
	languages: z.array(z.object({ language: z.string(), commits: z.number().int().min(0) })),
});
export type GithubLanguages = z.infer<typeof GithubLanguages>;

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

/** github `releases({ limit, days })`: his PUBLIC repositories' releases,
 *  newest first, one a repository a day. Nothing stored: no releases,
 *  `through` null. */
export const GithubReleases = z.object({
	/** The window's first day; null without a window. */
	from: IsoDay.nullable(),
	/** The newest release's day. */
	through: IsoDay.nullable(),
	/** Every release in the window (all of them without one), however many are listed. */
	total: z.number().int().min(0),
	releases: z.array(
		z.object({
			/** The Pacific day it was published. */
			date: IsoDay,
			/** owner/name, and its name alone. */
			repo: z.string(),
			name: z.string(),
			tag: z.string(),
			/** The tag without a crate prefix: "v0.15.2" for "sonos-sdk-v0.15.2". */
			version: z.string(),
			/** The release's title, if it has one. */
			title: z.string().nullable(),
			url: z.string().url(),
			language: z.string().nullable(),
			publishedAt: z.string().datetime(),
		}),
	),
});
export type GithubReleases = z.infer<typeof GithubReleases>;
