// Tristan's Bay Wheels rides, from his ride log, through the Data Worker's
// bike tools (src/sources/bike.ts): lifetime totals, a month, 7 days, the
// best days. The figures are the tools'; this words them.

import { addDays, daysBetween, mondayOf, monthEnd, periodRange, prevMonth, type Period as Shared } from "@whois/domain/time";
import { defineCapability, none, VERB_INPUT, type None, type VerbCall, type VerbInput } from "../core/capability";
import { count, dates, dayRange, listOf, longDate, miles, monthLabel, monthYear, shortDate } from "@whois/chat-protocol/format";
import { MAX_BEST_SPAN } from "@whois/domain/bike-rules";
import { bikeBest, bikeMonths, bikeTotals, bikeWeek, type BestDay, type BikeBest, type BikeMonth, type BikeTotals, type BikeWeek, type WeekDay } from "../sources/bike";
import { card } from "@whois/chat-protocol/cards";
import type { CalendarCell } from "@whois/chat-protocol/cards/calendar";
import type { Point } from "@whois/chat-protocol/cards/series";
import type { FigurePart } from "@whois/chat-protocol/parts/figure";
import type { Frame } from "@whois/chat-protocol/parts/frame";
import type { Row } from "@whois/chat-protocol/parts/rows";

const MONTH_NAMES = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** The follow-up that asks for a month: "how much did you ride in October 2026?" */
const monthQuestion = (key: string) => `how much did you ride in ${monthLabel(key)}?`;

/** The follow-up that asks for the last 7 days (stats by day). */
const WEEK_QUESTION = "how much did you ride this week?";

/** The follow-up that asks for the best days: "what was your best day
 *  ever?", "… in October 2026?" (list top). */
const bestQuestion = (key: string) => `what was your best day ${key === "all" ? "ever" : `in ${monthLabel(key)}`}?`;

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

/** "2026-12-12" → "2026-11". */
const lastMonth = (today: string) => prevMonth(today.slice(0, 7));

/** The shared periods it answers: the lifetime, or this or last month's
 *  figure. Any other month goes by name (`month`). */
const PERIODS = ["all_time", "this_month", "last_month"] as const satisfies readonly Shared[];

/** What a call asks: the best days (list top), the last 7 days (stats by
 *  day), or a figure, the lifetime or a month's (stats total). */
type View = "total" | "by_day" | "best";
const viewOf = (q: VerbInput): View => (q.verb === "list" ? "best" : q.verb === "stats" && q.by === "day" ? "by_day" : "total");

/** The month a call asks about, "YYYY-MM", or "all": a month by name, else
 *  this or last month, else the lifetime (or, best days, since the log
 *  began). */
const monthOf = (q: VerbInput, today: string) => {
	const { period, month } = q.verb === "list" || q.verb === "stats" ? q : { period: null, month: null };
	return month ?? (period === "this_month" || period === "last_month" ? periodRange(period, today).from!.slice(0, 7) : "all");
};

/** The questions' inputs: the lifetime or a month's miles, the last 7
 *  days, the best days since the log began ("all") or in a month. */
const totalInput = (month?: string): VerbCall => ({ verb: "stats", metric: "miles", by: "total", ...(month ? { month } : {}) });
const WEEK_INPUT: VerbCall = { verb: "stats", metric: "miles", by: "day" };
const bestInput = (key: string): VerbCall => ({ verb: "list", sort: "top", ...(key === "all" ? {} : { month: key }) });

/** A month to come isn't one to ask about. */
const begun = (month: string | null, today: string) => (month && month > today.slice(0, 7) ? "month: a month that has begun" : undefined);

/** A week entry's day, or the days it covers: "Dec 8", "Dec 7–8". */
const dayLabel = (d: { date: string; from?: string }) => (d.from ? dayRange(d.from, d.date) : shortDate(d.date));

/** The nights a span's entry covers that the log missed: "Dec 7", "Dec 6–7". */
const missed = (d: WeekDay) => {
	const before = addDays(d.date, -1);
	return d.from === before ? shortDate(before) : dayRange(d.from!, before);
};

/** Days a week entry covers, both ends counted. */
const spanDays = (d: { date: string; from?: string }) => (d.from ? daysBetween(d.from, d.date) + 1 : 1);

/** Everything the rides tool answers with: the totals (of a log with
 *  rows), the last 7 days, the month or the best days when asked, and
 *  what only its offers draw (`series`, `monthDays`). */
export type RidesResult = Omit<BikeTotals, "through" | "logStart"> & {
	through: string;
	logStart: string;
	week: WeekDay[];
	month?: BikeMonth;
	best?: BikeBest;
	series?: BikeMonth[];
	monthDays?: MonthDays;
};

/** This month's days as the log has them, the 1st through its latest
 *  day (bikeWeek's rules: `known`, a span's `from`), and today. */
export interface MonthDays {
	today: string;
	days: WeekDay[];
}

/** The tools' answers together; null when the log is empty. */
export function ridesResult(
	t: BikeTotals,
	w: BikeWeek,
	more: Partial<Pick<RidesResult, "month" | "best" | "series" | "monthDays">> = {},
): RidesResult | null {
	if (!t.through || !t.logStart) return null;
	return { ...t, through: t.through, logStart: t.logStart, week: w.days, ...more };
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

/** The last 7 days, as the by_day list shows them: the week's miles and
 *  rides, and the day with the most miles. */
export function weekText(r: RidesResult): string {
	const t = weekTotals(r.week);
	if (r.week.every((d) => !d.known)) return `My ride log only starts on ${longDate(r.logStart)}, so I can't see the last 7 days.`;
	if (!t.best) return "I haven't ridden in the last 7 days.";
	const best = t.days > 1 ? `, the most on ${dayLabel(t.best)} with ${miles(t.best.miles)} miles` : `, all on ${dayLabel(t.best)}`;
	// A night the log missed isn't a day off: say which, and which figure covers it.
	const spans = weekSpans(r.week).filter((d) => d.from);
	const gap = spans.length
		? ` My log has no record for ${listOf(spans.map(missed))}, so ${listOf(spans.map(dayLabel))} ${spans.length === 1 ? "is" : "are"} counted together.`
		: "";
	return `In the last 7 days I rode ${miles(t.miles)} miles over ${ridesCount(t.rides)}${best}.${gap}`;
}

/** "since the log began" or the month, as a best-days answer opens. */
const bestScope = (r: RidesResult, b: BikeBest) => (b.scope === "all" ? `Since my log began on ${longDate(r.logStart)}` : `In ${monthLabel(b.scope)}`);

const ridesCount = (n: number) => `${count(n)} ride${n === 1 ? "" : "s"}`;

/** The best days, as said: the top entry, honest about a span (days the
 *  log missed, counted together) and that a day's total isn't one ride. */
function bestText(r: RidesResult, b: BikeBest): string {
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
			note: `There are no days to rank in ${monthLabel(b.scope)}: ${before ? "it is before the log starts on logStart" : "the log has no record of it"}.`,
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
			`bestDays.top is the entries with the most miles, most first${b.scope === "all" ? ", since logStart only, not his whole account" : ""}.`,
			"Each is a day's total from a nightly snapshot, often several rides: a day, not a ride. The log has no single-ride distances, so it can't tell the longest single ride.",
			"An entry with span covers every day from `from` through `date` (`days` days) that the log missed, counted together, a range, not one day's riding; furthestSingleDay is the best single day.",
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
	return rowsCard(
		title,
		b.days.map((e) => ({
			title: dayLabel(e),
			value: `${miles(e.miles)} mi`,
			detail: e.from ? `${e.days} days, ${ridesCount(e.rides)}` : ridesCount(e.rides),
		})),
		caption,
	);
}

/** "by_day": the last 7 days as rows, whatever the month. A night the log
 *  missed folds into the next entry ("Dec 7–8"), never a "·": that's a day
 *  off. */
function weekCard(r: RidesResult) {
	const week = weekTotals(r.week).miles;
	return rowsCard(
		"bay wheels · last 7 days",
		weekSpans(r.week).map((d) => ({
			title: dayLabel(d),
			value: !d.known ? "no record" : d.miles > 0 ? `${miles(d.miles)} mi` : "·",
			...(d.from ? { detail: `${spanDays(d)} days` } : {}),
		})),
		week > 0 ? `${miles(week)} mi in all` : "no rides this week",
	);
}

/** "total": the lifetime miles, rides and speed under it, the last 7 days' miles. */
function lifetimeCard(r: RidesResult) {
	const week = weekTotals(r.week).miles;
	return milesCard(
		"bay wheels · lifetime",
		r.miles,
		[
			{ label: "rides", value: count(r.rides) },
			{ label: "average", value: `${miles(r.mph)} mph` },
		],
		week > 0 ? `${miles(week)} mi in the last 7 days` : "no rides in the last 7 days",
	);
}

/** A card of rows: the best days, or the last 7. */
const rowsCard = (title: string, rows: Row[], caption: string) => card.make({ name: "bike", title, parts: [{ type: "rows", source: "rides", rows }], caption });

/** A card of one figure: the miles, the rides (and speed) beside them, a note under them. */
const milesCard = (title: string, n: number, stats: { label: string; value: string }[], note?: string) =>
	card.make({ name: "bike", title, parts: [{ type: "figure", source: "rides", ...mileage(n), unit: "mi", stats, ...(note ? { note } : {}) } satisfies FigurePart] });

/** A stat's headline miles: the figure at the precision it's said in, and as said. */
const mileage = (n: number) => ({ value: Math.round(n * 10) / 10, display: miles(n) });

/** A month the chart can start on: one the log has, whose figure starts
 *  in it or the month before (a night or a few missed across the 1st),
 *  not one reaching back over months the log can't see. */
const starts = (m: BikeMonth) => m.known && (!m.from || m.from > `${prevMonth(m.month)}-01`);

/** The miles and rides this year so far (the log's latest day's year),
 *  summed from the chart's months, and the days they cover: not exact
 *  when a month of it has no record, spans a gap, or the log starts
 *  after Jan 1. Null when the chart has no month of the year. */
function yearFigure(r: RidesResult, window: BikeMonth[]): FigurePart | null {
	const year = r.through.slice(0, 4);
	const months = window.filter((m) => m.month.startsWith(year));
	const known = months.filter((m): m is KnownMonth => m.known);
	if (!known.length) return null;
	const first = monthSpan(r, known[0]!);
	const last = monthSpan(r, known.at(-1)!);
	const total = known.reduce((n, m) => n + m.miles, 0);
	const exact =
		first.start === `${year}-01-01` && known.length === months.length && months.length === Number(r.through.slice(5, 7)) && known.every((m) => !monthSpan(r, m).gapBefore && !monthSpan(r, m).gapAfter);
	return {
		type: "figure",
		source: "rides",
		...mileage(total),
		unit: "mi",
		metric: `in ${year}`,
		window: { label: year, from: first.start, to: last.end, through: last.end, rolling: false, partial: true },
		exact,
		stats: [{ label: "rides", value: count(known.reduce((n, m) => n + m.rides, 0)) }],
	};
}

/** "miles by month": this year's miles so far (`yearFigure`) over a line
 *  of the miles each month of the last 12 the log covers. A month it has no record of isn't a point (never a 0): the
 *  line runs past it, named under it; a month whose figure isn't the
 *  month (a gap across its edge) is named too. Null under two points. */
export function monthsCard(r: RidesResult) {
	const last = (r.series ?? []).slice(-12);
	const from = last.findIndex(starts);
	const window = from < 0 ? [] : last.slice(from);
	const known = window.filter((m): m is KnownMonth => m.known);
	if (known.length < 2) return null;
	// A bar a month: the month so far in the secondary ink, one whose figure
	// isn't its month (a gap, the log's first) dim.
	const points = known.map((m): Point => {
		const s = monthSpan(r, m);
		const mark = s.ongoing ? "today" : s.gapBefore || s.gapAfter || s.logStart ? "off" : undefined;
		return { x: `${m.month}-01`, y: Math.round(m.miles * 10) / 10, ...(mark ? { mark } : {}) };
	});
	const name = (m: BikeMonth) => monthYear(`${m.month}-01`);
	// An end that isn't its whole month (the log's first, the month so far, a gap) says the days it covers.
	const end = (m: KnownMonth) => {
		const { start, end } = monthSpan(r, m);
		return `${start === `${m.month}-01` && end === monthEnd(m.month) ? name(m) : dayRange(start, end)} · ${miles(m.miles)} mi`;
	};
	// Bars stand in even slots, a month each, so a month with no record
	// would close up unseen: then it's a line, which runs past it.
	const missing = window.filter((m) => !m.known);
	const inexact = known.filter((m) => {
		const s = monthSpan(r, m);
		return s.gapBefore || s.gapAfter;
	});
	const year = yearFigure(r, window);
	const caption = [
		// The chart's days, unless the year's figure over it already names them.
		...(year?.window?.from === monthSpan(r, known[0]!).start ? [] : [dates(monthSpan(r, known[0]!).start, monthSpan(r, known.at(-1)!).end)]),
		...(missing.length ? [`no record for ${listOf(missing.map(name))}`] : []),
		...(inexact.length ? [`${listOf(inexact.map(name))} not exact: gaps in my log`] : []),
	];
	return card.make({
		name: "bike",
		title: "bay wheels · miles by month",
		parts: [...(year ? [year] : []), { type: "chart", source: "rides", series: [{ label: "miles a month", points }], ...(missing.length ? {} : { mode: "bars" as const }), ends: [end(known[0]!), end(known.at(-1)!)] }],
		...(caption.length ? { caption } : {}),
	});
}

/** "days ridden this month": a calendar week a row, each day ridden or
 *  not, today and the days to come apart. A night the log missed isn't a
 *  day off: it's "?", the day that covers it ridden (weekSpans' rule),
 *  the range named under it. Null before the log has a day of the month. */
export function daysCard(r: RidesResult) {
	const md = r.monthDays;
	if (!md?.days.length) return null;
	const { today } = md;
	const month = today.slice(0, 7);
	const first = `${month}-01`;
	const last = monthEnd(month);
	const byDate = new Map(md.days.map((d) => [d.date, d]));
	const ridden = (d?: WeekDay) => !!d?.known && d.miles > 0;
	// Outside the month, or before the log: nothing to say.
	const cellOf = (date: string): CalendarCell => {
		if (date < first || date < r.logStart) return { state: "off" };
		if (date > today) return { state: "future" };
		const d = byDate.get(date);
		if (ridden(d)) return { state: "on" };
		if (date === today) return { state: "today" };
		return d?.known ? { state: "miss" } : { state: "off", mark: "?" };
	};
	const rows: { label: string; cells: CalendarCell[] }[] = [];
	for (let monday = mondayOf(first); monday <= last; monday = addDays(monday, 7))
		rows.push({ label: shortDate(monday), cells: Array.from({ length: 7 }, (_, i) => cellOf(addDays(monday, i))) });
	// The stats count the month's cells as drawn: ridden of ridden or not, and the "?".
	const cells = Array.from({ length: daysBetween(first, today) + 1 }, (_, i) => cellOf(addDays(first, i)));
	const rode = cells.filter((c) => c.state === "on").length;
	const recorded = rode + cells.filter((c) => c.state === "miss").length;
	const unknown = cells.filter((c) => c.mark === "?").length;
	const spans = md.days.filter((d) => d.from);
	const gap = spans.length
		? [`no record for ${listOf(spans.map(missed))}: ${listOf(spans.map(dayLabel))} counted together`]
		: [];
	return card.make({
		name: "bike",
		title: `bay wheels · days ridden, ${monthLabel(month)}`,
		parts: [
			{
				type: "grid",
				source: "rides",
				rows,
				legend: [
					{ state: "on", label: "rode" },
					{ state: "miss", label: "no ride" },
				],
			},
			{
				type: "figure",
				source: "rides",
				stats: [{ label: "days ridden", value: `${count(rode)} of ${count(recorded)}` }, ...(unknown ? [{ label: "no record", value: `${count(unknown)} day${unknown === 1 ? "" : "s"}` }] : [])],
			},
		],
		caption: [dates(first, today), ...gap],
	});
}

/** The template sentence, following the input like the card does: by day
 *  is the last 7 days (whatever the month), a month is that month, and "all"
 *  is the lifetime totals with the last 7 days after them. */
export function ridesText(r: RidesResult, input: object = {}): string {
	if (r.best) return bestText(r, r.best);
	if ("by" in input && input.by === "day") return weekText(r);
	const m = r.month;
	// The lifetime card shows the last 7 days: the totals only.
	if (!m) return `I've ridden ${miles(r.miles)} miles on Bay Wheels bikes over ${count(r.rides)} rides.`;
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

/** The weeks before the last 7 that reach back to this month's 1st,
 *  counted from today (the log's latest day is today or before): one
 *  load a week, four at most, alongside the call's own. */
const weeksBack = (today: string) => Math.ceil((daysBetween(`${today.slice(0, 7)}-01`, today) + 1) / 7) - 1;

/** This month's days, the 1st through the log's latest day, from the
 *  last 7 (`week`) and the weeks before them (`before`, oldest first).
 *  None before the log has a day of the month, or when the weeks weren't
 *  read against one latest day (cached either side of the nightly write):
 *  a seam would lose or repeat a day. */
function monthDays(week: BikeWeek, before: BikeWeek[], today: string): WeekDay[] {
	const first = `${today.slice(0, 7)}-01`;
	if (!week.through || week.through < first) return [];
	const n = before.length;
	if (before.some((w, i) => w.through !== addDays(week.through!, -7 * (n - i)))) return [];
	return [...before, week].flatMap((w) => w.days).filter((d) => d.date >= first);
}

/** A load only an offer needs: its failure drops the offer, not the answer. */
const optional = <T>(p: Promise<T>) => p.catch(() => undefined);

/** An offer, when its card draws. */
const offered = (key: string, label: string, widget: ReturnType<typeof card.make> | null) => (widget ? [{ key, label, widget }] : []);

export const bikeRides = defineCapability({
	name: "rides",
	topic: "his bike rides",
	tree: { name: "rides", emoji: "🚲", brief: "Bay Wheels trips, miles, best days" },
	description:
		"Tristan's Bay Wheels bike riding, from his ride log: lifetime miles, rides and average speed (his whole account), a month's, the last 7 days day by day, and his best days. The log keeps daily totals, not single rides.",
	input: VERB_INPUT,
	tool: false,
	verbs: {
		stats: {
			answers:
				'his Bay Wheels riding: miles "total" (with rides): all_time (or no period) his whole account, lifetime, with average speed; this or last month, or a month by name, that month and the days the figure covers. by day: the miles each of his ride log\'s last 7 days, for this week or recent days, never an earlier week (no period)',
			example: "how far have you biked?",
			takes: { metric: ["miles"], by: ["total", "day"], period: PERIODS },
			named: ["month"],
			usual: { period: "all_time" },
			check: ({ by, period, month }, today) =>
				by === "day" && (month || (period && period !== "all_time")) ? `by: day is the log's last 7 days, not ${month ?? period}: ask it with no period` : begun(month, today),
		},
		list: {
			answers: "top: his best days, the most miles in a day (the furthest, longest or biggest), since his ride log began (all_time or no period) or in a month; days, not single rides",
			example: "what was your best day on the bike?",
			takes: { sort: ["top"], period: PERIODS },
			named: ["month"],
			usual: { period: "all_time" },
			check: ({ month }, today) => begun(month, today),
		},
	},
	trust: "own",
	sources: [bikeTotals, bikeWeek, bikeMonths, bikeBest],
	// best ranks days since the log began ("all") or in the month, instead
	// of the month's figure.
	// A month comes from the last 36 (one cached answer for every month
	// question); one before them is before the log.
	// With CHAT_SHOW on, what its offers draw too: the same 36 months for
	// the chart, and for the last 7 days or this month, this month's days.
	run: async (q, ctx): Promise<RidesResult | None> => {
		const month = monthOf(q, ctx.today);
		const view = viewOf(q);
		const withDays = ctx.offering && (view === "by_day" || (view === "total" && month === ctx.today.slice(0, 7)));
		const back = withDays ? weeksBack(ctx.today) : 0;
		const [totals, week, months, best, before] = await Promise.all([
			ctx.load(bikeTotals),
			ctx.load(bikeWeek, { ago: 0 }),
			view === "best" ? undefined : month !== "all" ? ctx.load(bikeMonths, { months: 36 }) : ctx.offering ? optional(ctx.load(bikeMonths, { months: 36 })) : undefined,
			view === "best" ? ctx.load(bikeBest, { month }) : undefined,
			withDays ? optional(Promise.all(Array.from({ length: back }, (_, i) => ctx.load(bikeWeek, { ago: back - i })))) : undefined,
		]);
		const days = before ? monthDays(week, before, ctx.today) : undefined;
		const m = months && month !== "all" ? (months.series.find((x) => x.month === month) ?? { month, known: false as const }) : undefined;
		return (
			ridesResult(totals, week, {
				...(m ? { month: m } : {}),
				...(best ? { best } : {}),
				...(months ? { series: months.series } : {}),
				...(days ? { monthDays: { today: ctx.today, days } } : {}),
			}) ??
			none("My ride log is empty right now, so I can't tell you about my riding.", "No card: the ride log has no rows.")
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
				note: `There is no figure for ${monthLabel(month.month)}: ${before ? "it is before the log starts on logStart" : "the log has no record of it"}. Say so, then give the riding since logStart (sinceLogStart.miles): that is the answer and what the card shows. lifetime is his whole account, context only, never the month's figure.`,
				lifetime: {
					about: "Secondary context only: Tristan's whole Bay Wheels account, including riding from before logStart. Not the answer to a month question.",
					miles: lifeMiles,
					rides: lifeRides,
				},
			};
		}
		const span = month?.known ? monthSpan(r, month) : undefined;
		const notes = [
			...(noRecord.length
				? [
						`The log is one snapshot a night, and some nights are missing. The dates in last7Days.noRecord have no snapshot: they are unknown, not days off. A week entry with \`from\` covers every day from \`from\` through \`date\` together, a range ("Dec 7–8"), not one day's riding. daysRidden counts such a range once.`,
					]
				: []),
			...(month?.known && span && !span.whole
				? [
						`month is NOT exactly ${monthLabel(month.month)}: its miles and rides cover ${span.start} through ${span.end} (month.covers), because ${listOf([
							...(span.logStart ? ["the log starts then"] : []),
							...(span.gapBefore || span.gapAfter ? ["the log is missing nights at the month's edge and riding across a gap can't be split by day"] : []),
							...(span.ongoing ? ["the month isn't over"] : []),
						])}. It isn't the month's total (\"${shortRange(span.start, span.end)}\"), nor exact against another month.`,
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
			last7Days: {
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
	toText: (r, input) => (r ? ridesText(r, input) : "I can't reach my ride log right now."),
	// "total": the miles as a stat, rides and speed (or the month's rides)
	// under it. "by_day": the last 7 days as a list, whatever the month.
	toWidget: (r, q) => {
		if (!r) return null;
		if (r.best) return bestWidget(r, r.best);
		if (viewOf(q) === "by_day") return weekCard(r);
		const m = r.month?.known ? r.month : undefined;
		// A month the log can't see (before it, or with no record): the text
		// gives the riding since the log starts, so the card does too, with
		// the lifetime under it.
		if (r.month && !m)
			return milesCard(
				`bay wheels · since ${shortDate(r.logStart)}, ${r.logStart.slice(0, 4)}`,
				r.sinceLogStart.miles,
				[{ label: "rides", value: count(r.sinceLogStart.rides) }],
				`lifetime ${miles(r.miles)} mi over ${count(r.rides)} rides`,
			);
		if (m) return milesCard(`bay wheels · ${monthLabel(m.month)}`, m.miles, [{ label: "rides", value: count(m.rides) }], monthSpan(r, m).whole ? undefined : monthCaption(r, m));
		return lifetimeCard(r);
	},
	// Two others at most, the first that draw: after the last 7 days, this
	// month's days, the miles by month, the lifetime; after a month, this
	// month's days, the last 7 days, the miles by month; after the
	// lifetime, the last 7 days and the miles by month.
	offers: (r, q) => {
		if (r.best) return { key: "best", label: "best days, ranked" };
		// The year's figure is in the label: it answers "how far this year?", which no other figure does.
		const chart = monthsCard(r);
		const year = chart && (chart.data as Frame).parts.find((p): p is FigurePart => p.type === "figure");
		const months = offered("months", year ? `${year.display} mi this year${year.exact ? "" : " (not exact)"}, by month` : "miles by month", chart);
		const days = offered("days", "days ridden this month", daysCard(r));
		if (viewOf(q) === "by_day")
			return { key: "week", label: "last 7 days, day by day", others: [...days, ...months, { key: "total", label: "miles, lifetime", widget: lifetimeCard(r) }].slice(0, 2) };
		const week = { key: "week", label: "last 7 days, day by day", widget: weekCard(r) };
		if (r.month && !r.month.known) return { key: "month", label: "miles since the log starts", others: [week] };
		return r.month ? { key: "month", label: "miles, the month", others: [...days, week, ...months].slice(0, 2) } : { key: "total", label: "miles, lifetime", others: [week, ...months] };
	},
	suggestions: [
		{ id: "rides.lifetime", label: "how far have you biked?", input: totalInput() },
		{ id: "rides.last_month", label: "how much did you ride last month?", input: (today) => totalInput(lastMonth(today)) },
	],
	next: ["rides.last_month", "music.now"],
	// "how much did you ride in October 2026?", "… this week?": free, like a
	// suggestion.
	templates: [
		{ id: "rides.month", parse: (q) => ((m) => (m ? totalInput(m) : null))(parseMonthQuestion(q)) },
		{ id: "rides.best", parse: (q) => ((m) => (m ? bestInput(m) : null))(parseBestQuestion(q)) },
		{ id: "rides.week", parse: (q) => (/^how much did you ride this week[?.!\s]*$/i.test(q.trim()) ? WEEK_INPUT : null) },
	],
	// After a month: the month before (when the log reaches it), this week,
	// the lifetime. After 7 days: last month, the lifetime. After the
	// lifetime: this week, last month, the best day ever, music.
	followups: (q, r, today) => {
		const view = viewOf(q);
		const month = monthOf(q, today);
		const logMonth = r?.logStart.slice(0, 7);
		const week = { label: WEEK_QUESTION, input: WEEK_INPUT };
		// After the best days: the month's total, the month before's best
		// (while the log reaches it), the best ever. After the best ever:
		// last month's best, this week, the lifetime.
		if (view === "best") {
			const best = (key: string) => ({ label: bestQuestion(key), input: bestInput(key) });
			if (month === "all") return [...(logMonth && lastMonth(today) >= logMonth ? [best(lastMonth(today))] : []), week, "rides.lifetime"];
			const before = prevMonth(month);
			return [
				...(r?.best?.known ? [{ label: monthQuestion(month), input: totalInput(month) }] : []),
				...(logMonth && before >= logMonth ? [best(before)] : []),
				best("all"),
			];
		}
		if (view === "by_day") return ["rides.last_month", "rides.lifetime"];
		if (month !== "all") {
			const before = prevMonth(month);
			return [
				...(logMonth && before >= logMonth ? [{ label: monthQuestion(before), input: totalInput(before) }] : []),
				...(month === lastMonth(today) ? [] : ["rides.last_month"]),
				week,
				"rides.lifetime",
			];
		}
		return [week, "rides.last_month", { label: bestQuestion("all"), input: bestInput("all") }, "music.now"];
	},
});
