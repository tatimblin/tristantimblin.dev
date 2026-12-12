// Tristan's Bay Wheels rides, from his ride log (src/data/bike-stats.csv,
// read by src/tools/biking.ts): lifetime totals, a month, the last 7 days.

import { z } from "zod";
import { box, defineCapability } from "../core/capability";
import { count, longDate, miles, monthLabel, recentMonths, shortDate } from "../core/format";
import { rides, type RidesResult } from "../tools/biking";

/** "2026-12-12" → "2026-11". */
const lastMonth = (today: string) => recentMonths(today, 2)[1]!;

const input = (today: string) =>
	z
		.object({
			month: z
				.enum(["all", ...recentMonths(today)])
				.default("all")
				.describe("\"all\", or a month as YYYY-MM, worked out from today's date for words like \"last month\"."),
			view: z
				.enum(["total", "by_day"])
				.default("total")
				.describe("How the card shows it: \"total\" for the number, \"by_day\" for miles on each of the last 7 days."),
		})
		.strict();

export function ridesText(r: RidesResult | null): string {
	if (!r) return "My ride log is empty right now, so I can't tell you about my riding.";
	const week = r.week.reduce((s, d) => s + d.miles, 0);
	const life = `I've ridden ${miles(r.miles)} miles on Bay Wheels bikes over ${count(r.rides)} rides.`;
	const recent = week > 0 ? `In the last week I rode ${miles(week)} miles.` : "I haven't ridden in the last week.";
	const m = r.month;
	if (!m) return `${life} ${recent}`;
	if (!m.known) return `My ride log only starts on ${longDate(r.since)}, so I can't see ${monthLabel(m.key)}. ${life}`;
	const when = m.from ? `From ${longDate(m.from)}, when my log starts, to the end of ${monthLabel(m.key)}` : `In ${monthLabel(m.key)}`;
	if (m.miles === 0) return `${when} I didn't ride at all.`;
	return `${when} I rode ${miles(m.miles)} miles over ${count(m.rides)} rides.`;
}

export const bikeRides = defineCapability({
	name: "rides",
	topic: "his bike rides",
	hint: "my Bay Wheels rides, all time or a month like November",
	description:
		"Tristan's Bay Wheels bike riding, from his ride log. With month \"all\": lifetime miles, rides and average speed, plus the last 7 days. With a month: that month's miles and rides. The log starts in late 2025. Pick view \"by_day\" when the question is about recent days or a day-by-day breakdown, otherwise \"total\".",
	input,
	trust: "own",
	ttlSeconds: Infinity,
	run: async ({ month }, ctx) => rides(await ctx.sources.rides(), month === "all" ? {} : { month }),
	toModel: (r) => r,
	facts: (r) =>
		r
			? [
					r.since,
					r.asOf,
					r.miles,
					r.rides,
					r.hours,
					r.mph,
					...r.week.flatMap((d) => [d.date, d.miles]),
					...(r.month ? [r.month.key, r.month.miles, r.month.rides, ...(r.month.from ? [r.month.from] : [])] : []),
				]
			: [],
	toText: (r) => ridesText(r),
	toWidget: (r, { view }) => {
		if (!r) return null;
		const m = r.month?.known ? r.month : undefined;
		const week = r.week.map((d) => ({ label: shortDate(d.date), value: d.miles > 0 ? `${miles(d.miles)} mi` : "·" }));
		return box({
			name: "biking",
			title: m ? `bay wheels · ${monthLabel(m.key)}` : "bay wheels · lifetime",
			value: `${miles(m ? m.miles : r.miles)} mi`,
			caption: m
				? `${count(m.rides)} rides${m.from ? ` since ${shortDate(m.from)}` : ""}`
				: `${count(r.rides)} rides · ${miles(r.mph)} mph average`,
			// The last 7 days belong under the lifetime number, or wherever the
			// days were asked for.
			...(m && view !== "by_day" ? {} : { items: week }),
		});
	},
	sticker: "wheel",
	suggestions: [
		{ id: "bike.lifetime", label: "how far have you biked?", input: {} },
		{ id: "bike.last_month", label: "how much did you ride last month?", input: (today) => ({ month: lastMonth(today) }) },
	],
	next: ["bike.last_month", "music.now"],
});
