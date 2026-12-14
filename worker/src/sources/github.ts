// The Data Worker's github tools (data/src/github/tools.ts) as RPC sources
// (core/source.ts), with the domain schema for what each answers
// (@whois/domain/github): the Data Worker is its own deploy, so its shapes
// are checked at the edge, and a field it drops fails the call (the
// capability says it can't reach it) rather than a card.

import { GithubContributions } from "@whois/domain/github";
import { defineRpc, RPC_TTL } from "../core/source";

/** github `contributions({ days })`: the calendar over the last `days` days
 *  (up to 730) through the last day stored. Only the fields read here are
 *  checked; the languages and projects pass through unread. */
export const githubContributions = defineRpc({ source: "github", tool: "contributions", ttlSeconds: RPC_TTL, parse: (raw) => GithubContributions.parse(raw) });
