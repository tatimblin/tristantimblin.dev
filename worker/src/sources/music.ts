// The Data Worker's music history tools (data/src/music/history.ts), which
// pass each question through to the scrobbler, as RPC sources: read by the
// music_wrapped, music_stats and music_moments capabilities and, beside the
// live feed, by now_playing (history). Each answer is checked with its
// schema from @whois/domain/music, the contract's shapes.
//
// RPC inputs are flat (core/source.ts RpcInput): a stats period is a string
// ("all", "2025", "2025-03") and moments' kinds a comma-separated list; the
// Data Worker turns them into the contract's shapes.

import { History, Moments, StatsResult, Wrapped } from "@whois/domain/music";
import { defineRpc, RPC_TTL } from "../core/source";

export type { History, Moments, MomentKind, MusicEntry, StatsResult, Wrapped } from "@whois/domain/music";

/** music `wrapped({ year })`: a year's totals and top fives. */
export const musicWrapped = defineRpc({ source: "music", tool: "wrapped", ttlSeconds: RPC_TTL, parse: (raw) => Wrapped.parse(raw) });

/** music `stats({ metric, kind, period, artist?, track?, limit? })`: one structured question. */
export const musicStats = defineRpc({ source: "music", tool: "stats", ttlSeconds: RPC_TTL, parse: (raw) => StatsResult.parse(raw) });

/** music `moments({ year?, kinds?, limit? })`: discoveries, streaks, an obsession, comebacks, late nights. */
export const musicMoments = defineRpc({ source: "music", tool: "moments", ttlSeconds: RPC_TTL, parse: (raw) => Moments.parse(raw) });

/** music `history({ track_id?, track, artist })`: one track's plays and its
 *  artist's rank this year, for the now playing card. Reused for a minute
 *  only: a play may have been counted since. */
export const musicHistory = defineRpc({ source: "music", tool: "history", ttlSeconds: 60, parse: (raw) => History.parse(raw) });

/** The input that asks when the history starts: the first artist ever heard. */
export const HISTORY_START = { metric: "first", kind: "artist", period: "all" } as const;
