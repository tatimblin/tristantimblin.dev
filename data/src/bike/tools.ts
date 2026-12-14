// The bike tools: narrow reads for the chat and the MCP server, over
// bike_daily. Each is a rule from @whois/domain/bike-rules, which /ask's
// stand-in Data Worker runs too; answers are @whois/domain/bike's schemas.

import * as rules from "@whois/domain/bike-rules";
import type { DB } from "../db";
import { BadInput, wholeNumber } from "../source";

const days = async (db: DB) =>
	(await db.prepare("SELECT date, rides, distance AS miles, duration AS seconds FROM bike_daily ORDER BY date").all<rules.LogDay>()).results;

/** Lifetime totals as of the latest day read, and how much of it the log covers. */
export const bikeTotals = async (db: DB) => rules.bikeTotals(await days(db));

/** Riding per calendar month, the last N (default 12, up to 36) through the latest day read. */
export async function bikeMonths(db: DB, input: { months?: unknown }) {
	return rules.bikeMonths(await days(db), wholeNumber(input.months, "months", { max: 36, dflt: 12 }));
}

/** Seven days of riding: the log's last 7, or `ago` weeks before them (up to 52). */
export async function bikeWeek(db: DB, input: { ago?: unknown }) {
	return rules.bikeWeek(await days(db), wholeNumber(input.ago, "ago", { min: 0, max: 52, dflt: 0 }));
}

/** The days with the most miles, since the log began (`month` "all", the
 *  default) or in a month ("2026-10"). */
export async function bikeBest(db: DB, input: { month?: unknown }) {
	const month = input.month === undefined || input.month === "" ? "all" : input.month;
	if (typeof month !== "string" || !(month === "all" || /^\d{4}-\d{2}$/.test(month))) throw new BadInput('month is "all" or YYYY-MM');
	return rules.bikeBest(await days(db), month);
}
