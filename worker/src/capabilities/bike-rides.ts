// Tristan's Bay Wheels rides, from his ride log (src/data/bike-stats.csv,
// the `rideLog` dataset in src/tools/biking.ts): lifetime totals, a month, the last 7 days.

import { z } from "zod";
import { defineCapability } from "../core/capability";
import { count, dayRange, longDate, miles, monthLabel, monthsSince, recentMonths, shortDate } from "../core/format";
import { rideLog, rides, weekSpans, weekTotals, type RidesResult, type WeekDay } from "../tools/biking";
import { list, stat } from "../widgets";

/** "2026-12-12" → "2026-11". */
const lastMonth = (today: string) => recentMonths(today, 2)[1]!;

/** The earliest month the tool takes: a year before the log starts (Nov 22,
 *  2025), so a question about a month before it still reaches the log and
 *  gets "my log only starts on…" instead of a shrug. Fixed, so the tool's
 *  schema (and the prompt cache) changes only when the month rolls over. */
export const EARLIEST_MONTH = "2024-11";

/** Every month the tool takes, newest first. */
export const rideMonths = (today: string) => monthsSince(today, EARLIEST_MONTH);

/** A week entry's day, or the days it covers: "Dec 8", "Dec 7–8". */
const dayLabel = (d: WeekDay) => (d.from ? dayRange(d.from, d.date) : shortDate(d.date));

/** Days in a span, both ends counted. */
const spanDays = (d: WeekDay) => (d.from ? Math.round((Date.parse(d.date) - Date.parse(d.from)) / 864e5) + 1 : 1);

const listOf = (xs: string[]) => (xs.length < 2 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);

const input = (today: string) =>
	z
		.object({
			month: z
				.enum(["all", ...rideMonths(today)])
				.default("all")
				.describe("\"all\", or a month as YYYY-MM, worked out from today's date for words like \"last month\"."),
			view: z
				.enum(["total", "by_day"])
				.default("total")
				.describe("How the card shows it: \"total\" for the number, \"by_day\" for miles on each of the last 7 days."),
		})
		.strict();

/** The last 7 days, as the by_day list shows them: the week's miles and
 *  rides, and the day with the most miles. */
export function weekText(r: RidesResult): string {
	const t = weekTotals(r.week);
	if (!t.best) return "I haven't ridden in the last 7 days.";
	const rideCount = `${count(t.rides)} ride${t.rides === 1 ? "" : "s"}`;
	const best = t.days > 1 ? `, the most on ${dayLabel(t.best)} with ${miles(t.best.miles)} miles` : `, all on ${dayLabel(t.best)}`;
	// A night the log missed isn't a day off: say which, and which figure covers it.
	const spans = weekSpans(r.week).filter((d) => d.from);
	const missing = spans.map((d) => {
		const before = new Date(Date.parse(d.date) - 864e5).toISOString().slice(0, 10);
		return d.from === before ? shortDate(before) : dayRange(d.from!, before);
	});
	const gap = spans.length
		? ` My log has no record for ${listOf(missing)}, so ${listOf(spans.map(dayLabel))} ${spans.length === 1 ? "is" : "are"} counted together.`
		: "";
	return `In the last 7 days I rode ${miles(t.miles)} miles over ${rideCount}${best}.${gap}`;
}

/** The template sentence, following the input like the card does: by_day
 *  is the last 7 days (whatever the month), a month is that month, and "all"
 *  is the lifetime totals with the last 7 days after them. */
export function ridesText(r: RidesResult | null, input: { month?: string; view?: string } = {}): string {
	if (!r) return "My ride log is empty right now, so I can't tell you about my riding.";
	if (input.view === "by_day") return weekText(r);
	const week = weekTotals(r.week).miles;
	const life = `I've ridden ${miles(r.miles)} miles on Bay Wheels bikes over ${count(r.rides)} rides.`;
	const recent = week > 0 ? `In the last 7 days I rode ${miles(week)} miles.` : "I haven't ridden in the last 7 days.";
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
	sources: [rideLog],
	ttlSeconds: Infinity,
	run: async ({ month }, ctx) => rides(await ctx.load(rideLog), month === "all" ? {} : { month }),
	// The week's totals are worked out here, so the model reads the same
	// numbers the card and the template show instead of adding them up. The
	// week is as the card shows it: a night the log missed folds into the
	// next entry (`from` to `date`), and the model is told those days are
	// unknown, not days off.
	toModel: (r) => {
		if (!r) return null;
		const { miles: weekMiles, rides: weekRides, days, off, noRecord, best } = weekTotals(r.week);
		const strip = ({ known, ...d }: WeekDay) => (known ? d : { date: d.date, noRecord: true });
		return {
			...r,
			week: weekSpans(r.week).map(strip),
			last7Days: {
				miles: weekMiles,
				rides: weekRides,
				daysRidden: days,
				daysOff: off,
				...(noRecord.length ? { noRecord } : {}),
				...(best ? { bestDay: strip(best) } : {}),
			},
			...(noRecord.length
				? {
						note: "The log is one snapshot a night, and some nights are missing. The dates in last7Days.noRecord have no snapshot: they are unknown, NOT days off, so never say I didn't ride on them. A week entry with `from` covers every day from `from` through `date` together: say it as a range (\"Dec 7–8: N miles\"), never split it or credit it to one day. daysRidden counts such a range once.",
					}
				: {}),
		};
	},
	// Everything either card or template can show: lifetime totals, the
	// month, and the last 7 days (each day's date, miles and rides, and a
	// span's first day and length, so "Dec 7–8" grounds; the week's miles and
	// rides; the days ridden, off and unrecorded; "7 days" itself, as a span,
	// so "the last 7 days" passes without making 7 a figure).
	facts: (r) => {
		if (!r) return [];
		const t = weekTotals(r.week);
		return [
			r.since,
			r.asOf,
			r.miles,
			r.rides,
			r.hours,
			r.mph,
			// A day with no record gives its date only: its 0 isn't a figure.
			...r.week.flatMap((d) => (d.known ? [d.date, d.miles, d.rides, ...(d.from ? [d.from, `${spanDays(d)} days`] : [])] : [d.date])),
			`${r.week.length} days`,
			t.miles,
			t.rides,
			t.days,
			t.off,
			t.noRecord.length,
			...(r.month ? [r.month.key, r.month.miles, r.month.rides, ...(r.month.from ? [r.month.from] : [])] : []),
		];
	},
	toText: (r, input) => ridesText(r, input),
	// "total": the miles as a stat, rides and speed (or the month's rides)
	// under it. "by_day": the last 7 days as a list, whatever the month.
	toWidget: (r, { view }) => {
		if (!r) return null;
		const week = weekTotals(r.week).miles;
		if (view === "by_day")
			return list.make({
				name: "biking",
				title: "bay wheels · last 7 days",
				// A night the log missed folds into the next entry ("Dec 7–8"),
				// never a "·": that's a day off.
				items: weekSpans(r.week).map((d) => ({
					label: dayLabel(d),
					value: !d.known ? "no record" : d.miles > 0 ? `${miles(d.miles)} mi` : "·",
					...(d.from ? { detail: `${spanDays(d)} days` } : {}),
				})),
				caption: week > 0 ? `${miles(week)} mi in all` : "no rides this week",
			});
		const m = r.month?.known ? r.month : undefined;
		if (m)
			return stat.make({
				name: "biking",
				title: `bay wheels · ${monthLabel(m.key)}`,
				value: miles(m.miles),
				unit: "mi",
				items: [{ label: "rides", value: count(m.rides) }],
				...(m.from ? { caption: `since ${shortDate(m.from)}, when my log starts` } : {}),
			});
		return stat.make({
			name: "biking",
			title: "bay wheels · lifetime",
			value: miles(r.miles),
			unit: "mi",
			items: [
				{ label: "rides", value: count(r.rides) },
				{ label: "average", value: `${miles(r.mph)} mph` },
			],
			caption: week > 0 ? `${miles(week)} mi in the last 7 days` : "no rides in the last 7 days",
		});
	},
	sticker: "wheel",
	suggestions: [
		{ id: "bike.lifetime", label: "how far have you biked?", input: {} },
		{ id: "bike.last_month", label: "how much did you ride last month?", input: (today) => ({ month: lastMonth(today) }) },
	],
	next: ["bike.last_month", "music.now"],
});
