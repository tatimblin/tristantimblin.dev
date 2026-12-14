// Tristan's Bay Wheels rides, from his ride log, through the Data Worker's
// bike tools (src/sources/bike.ts): lifetime totals, a month, 7 days, the
// best days. The figures are the tools'; this words them.

import { addDays, monthEnd, prevMonth } from "@whois/domain/time";
import { z } from "zod";
import { defineCapability, none, type None } from "../core/capability";
import { count, dayRange, longDate, miles, monthLabel, monthsSince, recentMonths, shortDate } from "@whois/chat-protocol/format";
import { MAX_BEST_SPAN } from "@whois/domain/bike-rules";
import { bikeBest, bikeMonths, bikeTotals, bikeWeek, type BestDay, type BikeBest, type BikeMonth, type BikeTotals, type BikeWeek, type WeekDay } from "../sources/bike";
import { list, stat } from "@whois/chat-protocol/cards";

const MONTH_NAMES = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** The follow-up that asks for a month: "how much did you ride in October 2026?" */
export const monthQuestion = (key: string) => `how much did you ride in ${monthLabel(key)}?`;

/** The follow-up that asks for 7 days: "how much did you ride this week?",
 *  "… a week ago?", "… 3 weeks ago?" (weeks_ago, by_day). */
export const weekQuestion = (n: number) =>
	`how much did you ride ${n === 0 ? "this week" : n === 1 ? "a week ago" : `${n} weeks ago`}?`;

/** The follow-up that asks for the best days: "what was your best day
 *  ever?", "… in October 2026?" (view best). */
export const bestQuestion = (key: string) => `what was your best day ${key === "all" ? "ever" : `in ${monthLabel(key)}`}?`;

/** "october", "2026" → "2026-10"; null for a word that isn't a month. */
function monthKey(name: string, year: string): string | null {
	const i = MONTH_NAMES.indexOf(name.toLowerCase());
	return i < 0 ? null : `${year}-${String(i + 1).padStart(2, "0")}`;
}

/** The scope a best-day question names: "ever" → "all", "in october 2026" → "2026-10". */
function parseBestQuestion(q: string): string | null {
	const m = /^what was your best day (ever|in ([a-z]+) (\d{4}))[?.!\s]*$/i.exec(q.trim());
	if (!m) return null;
	return m[1]!.toLowerCase() === "ever" ? "all" : monthKey(m[2]!, m[3]!);
}

/** The month a question names, as the template reads it: "how much did you
 *  ride in october 2026" → "2026-10". */
function parseMonthQuestion(q: string): string | null {
	const m = /^how much did you ride in ([a-z]+) (\d{4})[?.!\s]*$/i.exec(q.trim());
	return m ? monthKey(m[1]!, m[2]!) : null;
}

/** The weeks back a question names: "this week" → 0, "a week ago" → 1, "3 weeks ago" → 3. */
function parseWeekQuestion(q: string): number | null {
	const m = /^how much did you ride (this week|a week ago|(\d{1,2}) weeks ago)[?.!\s]*$/i.exec(q.trim());
	if (!m) return null;
	return m[1]!.toLowerCase() === "this week" ? 0 : m[1]!.toLowerCase() === "a week ago" ? 1 : Number(m[2]);
}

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
const dayLabel = (d: { date: string; from?: string }) => (d.from ? dayRange(d.from, d.date) : shortDate(d.date));

/** Days a week entry covers, both ends counted. */
const spanDays = (d: { date: string; from?: string }) => (d.from ? (Date.parse(d.date) - Date.parse(d.from)) / 864e5 + 1 : 1);

/** Everything the rides tool answers with: the totals (of a log with
 *  rows), the 7 days (`weeksAgo` weeks back), and the month or the best
 *  days when asked. */
export type RidesResult = Omit<BikeTotals, "through" | "logStart"> & {
	through: string;
	logStart: string;
	week: WeekDay[];
	weeksAgo: number;
	month?: BikeMonth;
	best?: BikeBest;
};

/** The tools' answers together; null when the log is empty. */
export function ridesResult(t: BikeTotals, w: BikeWeek, more: { month?: BikeMonth; best?: BikeBest } = {}): RidesResult | null {
	if (!t.through || !t.logStart) return null;
	return { ...t, through: t.through, logStart: t.logStart, week: w.days, weeksAgo: w.ago, ...more };
}

/** A month the log has rows for. */
type KnownMonth = Extract<BikeMonth, { known: true }>;

/** What a month's figure covers: its first and last days, and why that
 *  isn't the month when it isn't (see BikeMonth). */
export function monthSpan(r: RidesResult, m: KnownMonth) {
	const start = m.from ?? `${m.month}-01`;
	const end = m.through ?? monthEnd(m.month);
	return {
		start,
		end,
		/** The figure is the whole month: exact, and the month is over. */
		whole: m.exact && m.through === undefined,
		/** The month began before the log did. */
		logStart: m.from === r.logStart,
		/** A gap across the 1st: the figure takes in days of the month before. */
		gapBefore: m.from !== undefined && m.from < m.month,
		/** The month isn't over: it runs to the log's latest day. */
		ongoing: m.through !== undefined && m.through === r.through,
		/** A gap across the month's end: its last days went to the next month. */
		gapAfter: m.through !== undefined && m.through !== r.through,
	};
}

/** The last 7 days as they read: a day with no snapshot folds into the
 *  day after it that has one (which covers both, `from` to `date`), and a
 *  day with no snapshot that nothing covers (before the log) stays, unknown. */
export function weekSpans(week: readonly WeekDay[]): WeekDay[] {
	const covered = (d: WeekDay) => week.some((e) => e.from !== undefined && e.from <= d.date && d.date < e.date);
	return week.filter((d) => d.known || !covered(d));
}

/** The last 7 days together: miles, rides, the entries ridden (a span of
 *  days counts once), the days off (a snapshot, and no riding), the days
 *  with no snapshot, and the entry with the most miles (the first, on a
 *  tie; none when there were no rides). */
export function weekTotals(week: readonly WeekDay[]) {
	const spans = weekSpans(week);
	const ridden = spans.filter((d) => d.miles > 0);
	return {
		miles: week.reduce((s, d) => s + d.miles, 0),
		rides: week.reduce((s, d) => s + d.rides, 0),
		days: ridden.length,
		off: spans.filter((d) => d.known && !d.from && d.miles === 0 && d.rides === 0).length,
		noRecord: week.filter((d) => !d.known).map((d) => d.date),
		best: ridden.reduce<WeekDay | undefined>((b, d) => (!b || d.miles > b.miles ? d : b), undefined),
	};
}

/** "September 15 to October 31, 2026"; the first year too when they differ. */
const longRange = (from: string, to: string) =>
	from.slice(0, 4) === to.slice(0, 4) ? `${longDate(from).replace(/, \d{4}$/, "")} to ${longDate(to)}` : `${longDate(from)} to ${longDate(to)}`;

/** "Sep 15 – Oct 31". */
const shortRange = (from: string, to: string) => `${shortDate(from)} – ${shortDate(to)}`;

/** Lifetime totals next to the log's own, so neither reads as the other. */
const sinceLogText = (r: RidesResult) =>
	`Since then I've ridden ${miles(r.sinceLogStart.miles)} miles over ${count(r.sinceLogStart.rides)} rides. Counting my riding from before the log, my Bay Wheels lifetime total is ${miles(r.miles)} miles over ${count(r.rides)} rides.`;

const listOf = (xs: string[]) => (xs.length < 2 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);

/** How far back the by_day view goes, in weeks: a closed list, so the
 *  tool's schema never changes with it. */
export const WEEKS_AGO = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;

/** The 7 days a result's week covers, as said: "the last 7 days", or "the 7
 *  days from Nov 29 to Dec 5". */
export const weekName = (r: RidesResult) =>
	r.weeksAgo ? `the 7 days from ${shortDate(r.week[0]!.date)} to ${shortDate(r.week.at(-1)!.date)}` : "the last 7 days";

const input = (today: string) =>
	z
		.object({
			month: z
				.enum(["all", ...rideMonths(today)])
				.default("all")
				.describe("\"all\", or a month as YYYY-MM, worked out from today's date for words like \"last month\". With view \"best\", \"all\" means since the log began."),
			view: z
				.enum(["total", "by_day", "best"])
				.default("total")
				.describe(
					"How the card shows it: \"total\" for the number, \"by_day\" for miles on each of 7 days, \"best\" for the days with the most miles (the furthest, longest or biggest day) since the log began or in the month.",
				),
			weeks_ago: z
				.literal(WEEKS_AGO)
				.default(0)
				.describe("For view \"by_day\": which 7 days. 0 is the log's last 7 days, 1 the 7 days before those, and so on. Use 0 with views \"total\" and \"best\"."),
		})
		.strict();

/** The last 7 days, as the by_day list shows them: the week's miles and
 *  rides, and the day with the most miles. */
export function weekText(r: RidesResult): string {
	const t = weekTotals(r.week);
	const name = weekName(r);
	if (r.week.every((d) => !d.known)) return `My ride log only starts on ${longDate(r.logStart)}, so I can't see ${name}.`;
	if (!t.best) return r.weeksAgo ? `I didn't ride in ${name}.` : "I haven't ridden in the last 7 days.";
	const best = t.days > 1 ? `, the most on ${dayLabel(t.best)} with ${miles(t.best.miles)} miles` : `, all on ${dayLabel(t.best)}`;
	// A night the log missed isn't a day off: say which, and which figure covers it.
	const spans = weekSpans(r.week).filter((d) => d.from);
	const missing = spans.map((d) => {
		const before = addDays(d.date, -1);
		return d.from === before ? shortDate(before) : dayRange(d.from!, before);
	});
	const gap = spans.length
		? ` My log has no record for ${listOf(missing)}, so ${listOf(spans.map(dayLabel))} ${spans.length === 1 ? "is" : "are"} counted together.`
		: "";
	return `In ${name} I rode ${miles(t.miles)} miles over ${ridesCount(t.rides)}${best}.${gap}`;
}

/** "since the log began" or the month, as a best-days answer opens. */
const bestScope = (r: RidesResult, b: BikeBest) => (b.scope === "all" ? `Since my log began on ${longDate(r.logStart)}` : `In ${monthLabel(b.scope)}`);

const ridesCount = (n: number) => `${count(n)} ride${n === 1 ? "" : "s"}`;

/** The best days, as said: the top entry, honest about a span (days the
 *  log missed, counted together) and that a day's total isn't one ride. */
export function bestText(r: RidesResult, b: BikeBest): string {
	if (!b.known)
		return b.scope < r.logStart
			? `My ride log only starts on ${longDate(r.logStart)}, so I can't see ${monthLabel(b.scope)}.`
			: `My ride log has no record for ${monthLabel(b.scope)}, so I can't pick a best day there.`;
	const top = b.days[0];
	if (!top)
		return b.unranked
			? `${bestScope(r, b)} I can't single out a day: my log only has riding there across gaps longer than a week.`
			: `${bestScope(r, b)} my log shows no riding.`;
	const daily = "My log keeps daily totals, not single rides.";
	if (!top.from) return `${bestScope(r, b)}, my furthest day was ${shortDate(top.date)} with ${miles(top.miles)} miles over ${ridesCount(top.rides)}. ${daily}`;
	const single = b.furthest ? ` My furthest single day was ${shortDate(b.furthest.date)} with ${miles(b.furthest.miles)} miles.` : "";
	return `${bestScope(r, b)}, my biggest stretch was ${dayLabel(top)} with ${miles(top.miles)} miles over ${ridesCount(top.rides)}, but that covers ${top.days} days my log counts together.${single} ${daily}`;
}

/** What the model reads for the best days: the ranking, and how to say it. */
function bestModel(r: RidesResult, b: BikeBest) {
	if (!b.known) {
		const before = b.scope < r.logStart;
		return {
			logStart: r.logStart,
			asOf: r.through,
			month: { key: b.scope, known: false, why: before ? "before the log starts" : "no record in the log" },
			note: `There are no days to rank in ${monthLabel(b.scope)}: ${before ? "it is before the log starts on logStart" : "the log has no record of it"}. Say so; never name a best day for it.`,
		};
	}
	const entry = (e: BestDay) => ({ date: e.date, ...(e.from ? { from: e.from, days: e.days, span: true } : {}), miles: e.miles, rides: e.rides });
	return {
		logStart: r.logStart,
		asOf: r.through,
		bestDays: {
			scope: b.scope === "all" ? "since logStart" : b.scope,
			top: b.days.map(entry),
			...(b.furthest ? { furthestSingleDay: entry(b.furthest) } : {}),
			daysRidden: b.ridden,
			...(b.unranked ? { unrankedLongGaps: b.unranked } : {}),
		},
		note: [
			`bestDays.top is the entries with the most miles, most first${b.scope === "all" ? ", since logStart only (not his whole account): say \"since\" logStart" : ""}.`,
			"Each is a day's total from a nightly snapshot, often several rides: the log has no single-ride distances, so say \"day\", never \"ride\" (\"my furthest day\", not \"my longest ride\"), and if asked for the longest single ride, say the log can't tell.",
			"An entry with span covers every day from `from` through `date` (`days` days) that the log missed, counted together: say it as a range and that it covers that many days, never as one day's riding; furthestSingleDay is the best single day.",
			...(b.unranked ? [`unrankedLongGaps stretches of more than ${MAX_BEST_SPAN} days the log missed are not ranked: their riding can't be split by day.`] : []),
		].join(" "),
	};
}

/** The best days as a list: each entry's day or span (flagged with its
 *  days, like the by_day list), miles and rides. */
function bestWidget(r: RidesResult, b: BikeBest) {
	const title = `bay wheels · best days ${b.scope === "all" ? `since ${shortDate(r.logStart)}, ${r.logStart.slice(0, 4)}` : `in ${monthLabel(b.scope)}`}`;
	const top = b.days[0];
	const caption = !b.known
		? b.scope < r.logStart
			? `my log starts ${shortDate(r.logStart)}, ${r.logStart.slice(0, 4)}`
			: "no record in my log"
		: [
				...(top?.from && b.furthest ? [`furthest single day ${shortDate(b.furthest.date)}: ${miles(b.furthest.miles)} mi`] : []),
				...(b.unranked ? [`${b.unranked} longer gap${b.unranked === 1 ? "" : "s"} in my log not ranked`] : []),
				"daily totals, not single rides",
			].join("; ");
	return list.make({
		name: "bike",
		title,
		items: b.days.map((e) => ({
			label: dayLabel(e),
			value: `${miles(e.miles)} mi`,
			detail: e.from ? `${e.days} days, ${ridesCount(e.rides)}` : ridesCount(e.rides),
		})),
		caption,
	});
}

/** A stat's headline miles: the figure at the precision it's said in, and as said. */
const mileage = (n: number) => ({ value: Math.round(n * 10) / 10, display: miles(n) });

/** The template sentence, following the input like the card does: by_day
 *  is the last 7 days (whatever the month), a month is that month, and "all"
 *  is the lifetime totals with the last 7 days after them. */
export function ridesText(r: RidesResult, input: { month?: string; view?: string } = {}): string {
	if (r.best) return bestText(r, r.best);
	if (input.view === "by_day") return weekText(r);
	const week = weekTotals(r.week).miles;
	const life = `I've ridden ${miles(r.miles)} miles on Bay Wheels bikes over ${count(r.rides)} rides.`;
	const recent = week > 0 ? `In the last 7 days I rode ${miles(week)} miles.` : "I haven't ridden in the last 7 days.";
	const m = r.month;
	if (!m) return `${life} ${recent}`;
	if (!m.known)
		return m.month < r.logStart
			? `My ride log only starts on ${longDate(r.logStart)}, so I can't see ${monthLabel(m.month)}. ${sinceLogText(r)}`
			: `My ride log has no record for ${monthLabel(m.month)}. It starts on ${longDate(r.logStart)}. ${sinceLogText(r)}`;
	const s = monthSpan(r, m);
	const rode = m.miles === 0 ? "I didn't ride at all." : `I rode ${miles(m.miles)} miles over ${count(m.rides)} rides.`;
	if (s.whole) return `In ${monthLabel(m.month)} ${rode}`;
	if (!s.gapBefore && !s.gapAfter) {
		if (s.logStart && !s.ongoing) return `From ${longDate(m.from!)}, when my log starts, to the end of ${monthLabel(m.month)} ${rode}`;
		if (s.ongoing && !s.logStart) return `So far in ${monthLabel(m.month)}, through ${longDate(m.through!)}, ${rode}`;
	}
	// Gaps in the log: say the days the figure really covers, and that it isn't the month.
	const why = [
		...(s.logStart ? [`my log starts on ${longDate(s.start)}`] : []),
		...(s.gapBefore ? [`my log has a gap across its start`] : []),
		...(s.gapAfter ? [`my log has a gap across its end`] : []),
		...(s.ongoing ? [`my log runs only to ${longDate(s.end)}`] : []),
	];
	return `I can't count ${monthLabel(m.month)} exactly: ${listOf(why)}. From ${longRange(s.start, s.end)} ${rode}`;
}

/** A month card's caption when its figure isn't exactly the month. */
function monthCaption(r: RidesResult, m: KnownMonth): string {
	const s = monthSpan(r, m);
	if (!s.gapBefore && !s.gapAfter) {
		if (s.logStart && !s.ongoing) return `since ${shortDate(s.start)}, when my log starts`;
		if (s.ongoing && !s.logStart) return `so far, through ${shortDate(s.end)}`;
	}
	return `covers ${shortRange(s.start, s.end)}${s.gapBefore || s.gapAfter ? ": gaps in my log" : ""}`;
}

export const bikeRides = defineCapability({
	name: "rides",
	topic: "his bike rides",
	hint: "my Bay Wheels rides, all time or a month like November",
	description:
		"Tristan's Bay Wheels bike riding, from his ride log. With month \"all\": lifetime miles, rides and average speed (for his whole Bay Wheels account, including riding from before the log), plus the last 7 days. With a month: that month's miles and rides, and the days the figure really covers. The daily log starts in late 2025 (logStart); sinceLogStart is the riding since then, which is less than the lifetime total. Pick view \"by_day\" when the question is about recent days, a week or a day-by-day breakdown; view \"best\" for the furthest, longest or biggest day (\"when did you ride the furthest?\", \"best day in October\"), the top days by miles since the log began (month \"all\") or in a month; otherwise \"total\". With by_day, weeks_ago picks the 7 days (\"the week before\" is one more than the week already shown). The log keeps daily totals, not single rides, so it can't tell the longest single ride. The days are the log's, which ends on asOf, usually yesterday.",
	input,
	trust: "own",
	sources: [bikeTotals, bikeWeek, bikeMonths, bikeBest],
	// weeks_ago moves the 7 days only for the by_day view: the totals always
	// give the last 7. best ranks days since the log began ("all") or in the
	// month, instead of the month's figure. A month comes from the last 36
	// (one cached answer for every month question); one before them is
	// before the log.
	run: async ({ month, view, weeks_ago }, ctx): Promise<RidesResult | None> => {
		const [totals, week, months, best] = await Promise.all([
			ctx.load(bikeTotals),
			ctx.load(bikeWeek, { ago: view === "by_day" ? weeks_ago : 0 }),
			view !== "best" && month !== "all" ? ctx.load(bikeMonths, { months: 36 }) : undefined,
			view === "best" ? ctx.load(bikeBest, { month }) : undefined,
		]);
		const m = months && (months.series.find((x) => x.month === month) ?? { month, known: false as const });
		return (
			ridesResult(totals, week, { ...(m ? { month: m } : {}), ...(best ? { best } : {}) }) ??
			none("My ride log is empty right now, so I can't tell you about my riding.", "No card: the ride log has no rows. Say so; never give a figure.")
		);
	},
	// The week's totals are worked out here, so the model reads the same
	// numbers the card and the template show instead of adding them up. The
	// week is as the card shows it: a night the log missed folds into the
	// next entry (`from` to `date`), and the model is told those days are
	// unknown, not days off.
	toModel: (r) => {
		if (!r) return null;
		if ("none" in r) return { note: r.note };
		if (r.best) return bestModel(r, r.best);
		const { miles: weekMiles, rides: weekRides, days, off, noRecord, best } = weekTotals(r.week);
		const strip = ({ known, ...d }: WeekDay) => (known ? d : { date: d.date, noRecord: true });
		const { logStart, through, miles: lifeMiles, rides: lifeRides, hours, mph, sinceLogStart, month } = r;
		// A month the log can't see (before it starts, or no record): the
		// card and the template give the riding since the log starts, so the
		// model reads that first, with the lifetime after it as context only.
		// (A live Sonnet reply gave the lifetime total as the answer here.)
		if (month && !month.known) {
			const before = month.month < logStart;
			return {
				sinceLogStart: {
					about: "The answer: the riding since the log started, what the card shows.",
					from: logStart,
					to: through,
					miles: sinceLogStart.miles,
					rides: sinceLogStart.rides,
				},
				logStart,
				asOf: through,
				month: { key: month.month, known: false, why: before ? "before the log starts" : "no record in the log" },
				note: `There is no figure for ${monthLabel(month.month)}: ${before ? "it is before the log starts on logStart" : "the log has no record of it"}. Say so, then give the riding since logStart (sinceLogStart.miles over sinceLogStart.rides rides): that is the answer and what the card shows. lifetime is secondary context: never give it instead of sinceLogStart, and if you mention it at all, after sinceLogStart and as the whole account.`,
				lifetime: {
					about: "Secondary context only: Tristan's whole Bay Wheels account, including riding from before logStart. Not the answer to a month question.",
					miles: lifeMiles,
					rides: lifeRides,
				},
			};
		}
		const span = month?.known ? monthSpan(r, month) : undefined;
		// The last 7 days, or (weeks_ago) 7 earlier ones, named for what they are.
		const weekKey = r.weeksAgo ? "sevenDays" : "last7Days";
		const notes = [
			...(noRecord.length
				? [
						`The log is one snapshot a night, and some nights are missing. The dates in ${weekKey}.noRecord have no snapshot: they are unknown, NOT days off, so never say I didn't ride on them. A week entry with \`from\` covers every day from \`from\` through \`date\` together: say it as a range ("Dec 7–8: N miles"), never split it or credit it to one day. daysRidden counts such a range once.`,
					]
				: []),
			...(month?.known && span && !span.whole
				? [
						`month is NOT exactly ${monthLabel(month.month)}: its miles and rides cover ${span.start} through ${span.end} (month.covers), because ${listOf([
							...(span.logStart ? ["the log starts then"] : []),
							...(span.gapBefore || span.gapAfter ? ["the log is missing nights at the month's edge and riding across a gap can't be split by day"] : []),
							...(span.ongoing ? ["the month isn't over"] : []),
						])}. Say the figure covers those dates (\"${shortRange(span.start, span.end)}: N miles\"), never call it the month's total, and never compare it with another month as if either were exact.`,
					]
				: []),
		];
		return {
			lifetime: {
				about: "Tristan's whole Bay Wheels account, including all his riding from before logStart. NOT the riding since logStart: for that, use sinceLogStart.",
				miles: lifeMiles,
				rides: lifeRides,
				hours,
				mph,
			},
			logStart,
			asOf: through,
			sinceLogStart: { from: logStart, to: through, miles: sinceLogStart.miles, rides: sinceLogStart.rides },
			week: weekSpans(r.week).map(strip),
			[weekKey]: {
				...(r.weeksAgo ? { from: r.week[0]!.date, to: r.week.at(-1)!.date, weeksAgo: r.weeksAgo } : {}),
				miles: weekMiles,
				rides: weekRides,
				daysRidden: days,
				daysOff: off,
				...(noRecord.length ? { noRecord } : {}),
				...(best ? { bestDay: strip(best) } : {}),
			},
			...(month ? { month: { ...month, ...(span ? { covers: { from: span.start, to: span.end } } : {}) } } : {}),
			...(notes.length ? { note: notes.join(" ") } : {}),
		};
	},
	// Everything either card or template can show: lifetime totals, the
	// month, and the last 7 days (each day's date, miles and rides, and a
	// span's first day and length, so "Dec 7–8" grounds; the week's miles and
	// rides; the days ridden, off and unrecorded; "7 days" itself, as a span,
	// so "the last 7 days" passes without making 7 a figure).
	facts: (r) => {
		if (!r) return [];
		if ("none" in r) return r.facts;
		const t = weekTotals(r.week);
		return [
			r.logStart,
			r.through,
			r.miles,
			r.rides,
			r.hours,
			r.mph,
			r.sinceLogStart.miles,
			r.sinceLogStart.rides,
			// A day with no record gives its date only: its 0 isn't a figure.
			...r.week.flatMap((d) => (d.known ? [d.date, d.miles, d.rides, ...(d.from ? [d.from, addDays(d.date, -1), `${spanDays(d)} days`] : [])] : [d.date])),
			`${r.week.length} days`,
			t.miles,
			t.rides,
			t.days,
			t.off,
			t.noRecord.length,
			...(r.month ? [r.month.month, ...(r.month.known ? [r.month.miles, r.month.rides] : [])] : []),
			// The days a month's figure covers, its ends named in the template.
			...(r.month?.known ? Object.values(monthSpan(r, r.month)).filter((v) => typeof v === "string") : []),
			// The best days: each entry's day (a span's first day and length
			// too), miles and rides; how many were ranked and left out.
			...(r.best
				? [
						...(r.best.scope === "all" ? [] : [r.best.scope]),
						...[...r.best.days, ...(r.best.furthest ? [r.best.furthest] : [])].flatMap((e) => [e.date, e.miles, e.rides, ...(e.from ? [e.from, `${e.days} days`] : [])]),
						r.best.days.length,
						r.best.ridden,
						r.best.unranked,
						`${MAX_BEST_SPAN} days`,
					]
				: []),
		];
	},
	toText: (r, input) => (!r ? "I can't reach my ride log right now." : "none" in r ? r.none : ridesText(r, input)),
	// "total": the miles as a stat, rides and speed (or the month's rides)
	// under it. "by_day": the last 7 days as a list, whatever the month.
	toWidget: (r, { view }) => {
		if (!r || "none" in r) return null;
		if (r.best) return bestWidget(r, r.best);
		const week = weekTotals(r.week).miles;
		if (view === "by_day")
			return list.make({
				name: "bike",
				title: r.weeksAgo ? `bay wheels · ${dayRange(r.week[0]!.date, r.week.at(-1)!.date)}` : "bay wheels · last 7 days",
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
		// A month the log can't see (before it, or with no record): the text
		// gives the riding since the log starts, so the card does too, with
		// the lifetime under it.
		if (r.month && !m)
			return stat.make({
				name: "bike",
				title: `bay wheels · since ${shortDate(r.logStart)}, ${r.logStart.slice(0, 4)}`,
				...mileage(r.sinceLogStart.miles),
				unit: "mi",
				items: [{ label: "rides", value: count(r.sinceLogStart.rides) }],
				caption: `lifetime ${miles(r.miles)} mi over ${count(r.rides)} rides`,
			});
		if (m)
			return stat.make({
				name: "bike",
				title: `bay wheels · ${monthLabel(m.month)}`,
				...mileage(m.miles),
				unit: "mi",
				items: [{ label: "rides", value: count(m.rides) }],
				...(monthSpan(r, m).whole ? {} : { caption: monthCaption(r, m) }),
			});
		return stat.make({
			name: "bike",
			title: "bay wheels · lifetime",
			...mileage(r.miles),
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
		{ id: "rides.lifetime", label: "how far have you biked?", input: {} },
		{ id: "rides.last_month", label: "how much did you ride last month?", input: (today) => ({ month: lastMonth(today) }) },
	],
	next: ["rides.last_month", "music.now"],
	// "how much did you ride in October 2026?" and "… 2 weeks ago?": free,
	// like a suggestion, while the month or week is one the tool takes.
	templates: [
		{ id: "rides.month", parse: (q) => ((m) => (m ? { month: m } : null))(parseMonthQuestion(q)) },
		{ id: "rides.best", parse: (q) => ((m) => (m ? { view: "best" as const, month: m } : null))(parseBestQuestion(q)) },
		{ id: "rides.week", parse: (q) => ((n) => (n === null ? null : { view: "by_day" as const, weeks_ago: n as (typeof WEEKS_AGO)[number] }))(parseWeekQuestion(q)) },
	],
	// After a month: the month before (when the log reaches it), this week,
	// the lifetime. After 7 days: the 7 before them (while the log reaches
	// them), last month, the lifetime. After the lifetime: this week, last
	// month, music.
	followups: ({ month, view, weeks_ago }, res, today) => {
		const r = res && !("none" in res) ? res : null;
		const logMonth = r?.logStart.slice(0, 7);
		// After the best days: the month's total, the month before's best
		// (while the log reaches it), the best ever. After the best ever:
		// last month's best, this week, the lifetime.
		if (view === "best") {
			const best = (key: string) => ({ label: bestQuestion(key), input: { view: "best" as const, month: key } });
			if (month === "all") return [...(logMonth && lastMonth(today) >= logMonth ? [best(lastMonth(today))] : []), { label: weekQuestion(0), input: { view: "by_day" as const, weeks_ago: 0 as const } }, "rides.lifetime"];
			const before = prevMonth(month);
			return [
				...(r?.best?.known ? [{ label: monthQuestion(month), input: { month } }] : []),
				...(logMonth && before >= logMonth ? [best(before)] : []),
				best("all"),
			];
		}
		if (view === "by_day") {
			const older = weeks_ago + 1;
			const reaches = r && WEEKS_AGO.includes(older as (typeof WEEKS_AGO)[number]) && r.week[0]!.date > r.logStart;
			return [...(reaches ? [{ label: weekQuestion(older), input: { view: "by_day" as const, weeks_ago: older as (typeof WEEKS_AGO)[number] } }] : []), "rides.last_month", "rides.lifetime"];
		}
		if (month !== "all") {
			const before = prevMonth(month);
			return [
				...(logMonth && before >= logMonth ? [{ label: monthQuestion(before), input: { month: before } }] : []),
				...(month === lastMonth(today) ? [] : ["rides.last_month"]),
				{ label: weekQuestion(0), input: { view: "by_day" as const, weeks_ago: 0 as const } },
				"rides.lifetime",
			];
		}
		return [{ label: weekQuestion(0), input: { view: "by_day" as const, weeks_ago: 0 as const } }, "rides.last_month", "music.now"];
	},
});
