// The Data Worker's hevy tools (data/src/hevy/tools.ts) as RPC sources
// (core/source.ts), with a zod schema for what each answers: the Data Worker
// is its own deploy, so its shapes are checked at the edge, and a field it
// drops fails the call (the capability says it can't reach it) rather than
// a card.

import { HevyWeeks } from "@whois/domain/hevy";
import { defineRpc, RPC_TTL } from "../core/source";

// The answer's schema is @whois/domain/hevy's, shared with the data Worker's contract test.
export type { HevyWeek, HevyWeeks } from "@whois/domain/hevy";

/** hevy `weeks({ weeks })`: up to 26 calendar weeks through yesterday. */
export const hevyWeeks = defineRpc({ source: "hevy", tool: "weeks", ttlSeconds: RPC_TTL, parse: (raw) => HevyWeeks.parse(raw) });
