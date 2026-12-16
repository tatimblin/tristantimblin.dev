// The Data Worker's hevy tools (data/src/hevy/tools.ts) as RPC sources
// (core/source.ts), with a zod schema for what each answers: the Data Worker
// is its own deploy, so its shapes are checked at the edge, and a field it
// drops fails the call (the capability says it can't reach it) rather than
// a card.

import { HevyMuscles, HevyProgress, HevySession, HevySore, HevyWeeks } from "@whois/domain/hevy";
import { defineRpc, RPC_TTL } from "../core/source";

// The answers' schemas are @whois/domain/hevy's, shared with the data Worker's contract test.
export type { HevyMuscles, HevyProgress, HevySession, HevySore, HevyWeek, HevyWeeks } from "@whois/domain/hevy";

/** hevy `weeks({ weeks })`: up to 26 calendar weeks through yesterday. */
export const hevyWeeks = defineRpc({ source: "hevy", tool: "weeks", ttlSeconds: RPC_TTL, parse: (raw) => HevyWeeks.parse(raw) });

/** hevy `muscles({ days })`: work sets by muscle group over 7 to 90 days. */
export const hevyMuscles = defineRpc({ source: "hevy", tool: "muscles", ttlSeconds: RPC_TTL, parse: (raw) => HevyMuscles.parse(raw) });

/** hevy `session({ ago })`: one workout, today's included. Reused for a
 *  minute only: it may be live, or today's may just have been saved. */
export const hevySession = defineRpc({ source: "hevy", tool: "session", ttlSeconds: 60, parse: (raw) => HevySession.parse(raw) });

/** hevy `sore({ days })`: the groups worked in the last few days through today. */
export const hevySore = defineRpc({ source: "hevy", tool: "sore", ttlSeconds: 60, parse: (raw) => HevySore.parse(raw) });

/** hevy `progress({ exercise?, weeks?, limit? })`: weighted lifts' weekly estimated max, in lb. */
export const hevyProgress = defineRpc({ source: "hevy", tool: "progress", ttlSeconds: RPC_TTL, parse: (raw) => HevyProgress.parse(raw) });
