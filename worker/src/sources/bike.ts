// The Data Worker's bike tools (data/src/bike/tools.ts) as RPC sources
// (core/source.ts), read by the rides and activity capabilities. Each
// answer is checked at the edge with its schema from @whois/domain/bike;
// the rules behind them (a month's edges, a missed night, the best days)
// are @whois/domain/bike-rules, so /ask only words them.

import { BikeBest, BikeMonths, BikeTotals, BikeWeek } from "@whois/domain/bike";
import { defineRpc, RPC_TTL } from "../core/source";

export type { BestDay, BikeBest, BikeMonth, BikeMonths, BikeTotals, BikeWeek, WeekDay } from "@whois/domain/bike";

/** bike `totals()`: lifetime totals and the riding since the log's first day. */
export const bikeTotals = defineRpc({ source: "bike", tool: "totals", ttlSeconds: RPC_TTL, parse: (raw) => BikeTotals.parse(raw) });

/** bike `months({ months })`: rides, miles and hours per calendar month, up to 36. */
export const bikeMonths = defineRpc({ source: "bike", tool: "months", ttlSeconds: RPC_TTL, parse: (raw) => BikeMonths.parse(raw) });

/** bike `week({ ago })`: the log's last 7 days, or `ago` weeks before them. */
export const bikeWeek = defineRpc({ source: "bike", tool: "week", ttlSeconds: RPC_TTL, parse: (raw) => BikeWeek.parse(raw) });

/** bike `best({ month })`: the days with the most miles, "all" or in a month. */
export const bikeBest = defineRpc({ source: "bike", tool: "best", ttlSeconds: RPC_TTL, parse: (raw) => BikeBest.parse(raw) });
