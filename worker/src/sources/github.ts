// The Data Worker's github tools (data/src/github/tools.ts) as RPC sources
// (core/source.ts), with the domain schema for what each answers
// (@whois/domain/github): the Data Worker is its own deploy, so its shapes
// are checked at the edge, and a field it drops fails the call (the
// capability says it can't reach it) rather than a card.

import { GithubContributions, GithubDays, GithubLanguages, GithubProjects, GithubReleases, GithubStreaks } from "@whois/domain/github";
import { defineRpc, RPC_TTL } from "../core/source";

/** github `contributions({ days })`: the calendar over the last `days` days
 *  (up to 730) through the last day stored. */
export const githubContributions = defineRpc({ source: "github", tool: "contributions", ttlSeconds: RPC_TTL, parse: (raw) => GithubContributions.parse(raw) });

/** github `days({ days })`: the calendar day by day, oldest first, through the last day stored. */
export const githubDays = defineRpc({ source: "github", tool: "days", ttlSeconds: RPC_TTL, parse: (raw) => GithubDays.parse(raw) });

/** github `streaks()`: the current and longest runs of days with a contribution. */
export const githubStreaks = defineRpc({ source: "github", tool: "streaks", ttlSeconds: RPC_TTL, parse: (raw) => GithubStreaks.parse(raw) });

/** github `projects({ days, limit })`: public repositories by days with a commit; never a private one. */
export const githubProjects = defineRpc({ source: "github", tool: "projects", ttlSeconds: RPC_TTL, parse: (raw) => GithubProjects.parse(raw) });

/** github `languages({ days })`: public repositories' commits by language. */
export const githubLanguages = defineRpc({ source: "github", tool: "languages", ttlSeconds: RPC_TTL, parse: (raw) => GithubLanguages.parse(raw) });

/** github `releases({ limit, days })`: his public repositories' releases, newest first. */
export const githubReleases = defineRpc({ source: "github", tool: "releases", ttlSeconds: RPC_TTL, parse: (raw) => GithubReleases.parse(raw) });
