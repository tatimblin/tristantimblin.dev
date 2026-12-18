// The Data Worker's pageviews tools (data/src/pageviews/tools.ts) as RPC
// sources (core/source.ts), with the domain schema for what each answers
// (@whois/domain/pageviews-tools): checked at the edge, so a field it drops
// fails the call (the readers capability says it can't reach it) rather
// than a card.

import { PageviewsTop, PageviewsTrend } from "@whois/domain/pageviews-tools";
import { defineRpc, RPC_TTL } from "../core/source";

/** pageviews `trend({ days, by })`: site-wide visitors over the last `days`
 *  days collected (up to 366, or "all"), by day, week or month. */
export const pageviewsTrend = defineRpc({ source: "pageviews", tool: "trend", ttlSeconds: RPC_TTL, parse: (raw) => PageviewsTrend.parse(raw) });

/** pageviews `top({ window, kind, limit })`: the most-read posts and demos. */
export const pageviewsTop = defineRpc({ source: "pageviews", tool: "top", ttlSeconds: RPC_TTL, parse: (raw) => PageviewsTop.parse(raw) });
