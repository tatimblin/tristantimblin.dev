// How many times Tristan did something over a period: days at the gym this
// week, GitHub contributions, Bay Wheels rides this month, and (as the
// sources join) plays. One tool for
// every count, `activity({ source, measure, period })`, drawn as one generic
// card, tally@1 (@whois/chat-protocol/cards/tally.ts). The model picks only closed enums; the
// server works out the period and says what the source really covered.
//
// Each source is an adapter below: it reads its data (the Data Worker over
// RPC, sources/<source>.ts) and returns a `Counted`: the card's data, the lead of
// the template sentence, the facts a reply may state, and a note for the
// model. A pair the source can't answer (gym commits, gym this month before
// the Data Worker has per-day data) is refused with the reason, so the model
// can call again.

import { z } from "zod";
import { askedBy, defineCapability, none, ToolRefusal, type None, type ToolContext } from "../core/capability";
import { addDays, mondayOf, monthEnd, prevMonth } from "@whois/domain/time";
import { count, miles, monthLabel, shortDate } from "@whois/chat-protocol/format";
import { bikeMonths } from "../sources/bike";
import { githubContributions } from "../sources/github";
import { hevyWeeks, type HevyWeek } from "../sources/hevy";
import { tally } from "@whois/chat-protocol/cards";
import { deltaWords, type TallyData } from "@whois/chat-protocol/cards/tally";

export const SOURCES = ["gym", "code", "bike"] as const;
type ActivitySource = (typeof SOURCES)[number];

const MEASURES = ["days", "workouts", "contributions", "rides"] as const;
type Measure = (typeof MEASURES)[number];

const PERIODS = ["this_week", "last_week", "last_7_days", "last_30_days", "this_month", "last_month"] as const;
type Period = (typeof PERIODS)[number];

/** The measures each source counts, its default first. */
const MEASURES_OF: Record<ActivitySource, readonly Measure[]> = {
	gym: ["days", "workouts"],
	code: ["contributions", "days"],
	bike: ["rides"],
};

/** The periods each source can answer today. */
const PERIODS_OF: Record<ActivitySource, readonly Period[]> = {
	gym: ["this_week", "last_week"],
	code: ["this_week", "last_week", "last_7_days", "last_30_days"],
	// The Data Worker counts rides by calendar month; a week of riding is the rides tool's.
	bike: ["this_month", "last_month"],
};

/** Where a refused period goes instead, said with the refusal. */
const ELSEWHERE: Partial<Record<ActivitySource, string>> = { bike: "For rides in a week, call rides instead." };

/** How a source is named on its card. */
const SOURCE_TITLE: Record<ActivitySource, string> = { gym: "gym", code: "GitHub", bike: "bike" };

/** The card's name (its client renderer), by source. */
const SOURCE_NAME: Record<ActivitySource, string> = { gym: "hevy", code: "github", bike: "bike" };

type Say = { past: string; perfect: string; one: string; other: string };

/** How each source's measures are said: the verb (past and perfect) and the noun. */
const SAY: Record<ActivitySource, Partial<Record<Measure, Say>>> = {
	gym: {
		days: { past: "trained on", perfect: "trained on", one: "day", other: "days" },
		workouts: { past: "logged", perfect: "logged", one: "workout", other: "workouts" },
	},
	code: {
		contributions: { past: "made", perfect: "made", one: "contribution", other: "contributions" },
		days: { past: "was active on", perfect: "been active on", one: "day", other: "days" },
	},
	bike: {
		rides: { past: "took", perfect: "taken", one: "Bay Wheels ride", other: "Bay Wheels rides" },
	},
};

/** What an adapter returns: the card (bar its title, which the period
 *  names), the template's opening words, its facts and a note. Or no card,
 *  with the sentence that says why. */
export type Counted =
	| {
			card: Omit<TallyData, "title" | "name">;
			/** "This week, through Dec 11," */
			lead: string;
			/** A sentence after the count: the plan, the comparison. */
			more?: string;
			facts: (string | number)[];
			note?: string;
	  }
	| None;

type ActivityResult = Counted & { source: ActivitySource; measure: Measure; period: Period };

// SHARED -----------------------------------------------------------------------
//
// What the adapters say alike: a calendar week, a comparison, a period not
// yet over.

const DAY_MS = 864e5;

const plural = (n: number, one: string, other: string) => (n === 1 ? one : other);

/** The Monday of the calendar week a period names. */
const mondayFor = (period: Period, today: string) => addDays(mondayOf(today), period === "last_week" ? -7 : 0);

/** A calendar week's card label and lead: "This week, through Dec 11," while
 *  it runs, else "Last week (Nov 30 – Dec 6),". */
function weekWords(period: Period, from: string, to: string, through: string, partial: boolean) {
	const week = period === "this_week" ? "This week" : "Last week";
	return { label: week.toLowerCase(), lead: partial ? `${week}, through ${shortDate(through)},` : `${week} (${shortDate(from)} – ${shortDate(to)}),` };
}

/** The sentence after a count compared with the period before. */
const compared = (c: { label: string; delta: number }) => (c.delta ? `That's ${deltaWords(c.delta, count)} than ${c.label}.` : `That's the same as ${c.label}.`);

/** The note's line for a week or month that isn't over. */
const soFar = (unit: "week" | "month") => `The ${unit} isn't over: say "so far".`;

// GYM --------------------------------------------------------------------------

async function gym(measure: Measure, period: Period, ctx: ToolContext): Promise<Counted> {
	const monday = mondayFor(period, ctx.today);
	const h = await ctx.load(hevyWeeks, { weeks: 2 });
	if (!h.through) return none("My gym log is empty right now.", "No card: the Data Worker has no gym log stored. Say so; never give a count.");
	const wk: HevyWeek | undefined = h.weeks.find((w) => w.from === monday);
	if (!wk || wk.daysElapsed === 0)
		return none(
			period === "this_week"
				? `This week only began today, and my gym log runs through yesterday, so there's nothing in it yet.`
				: `My gym log has nothing for the week of ${shortDate(monday)}.`,
			"No card: the week has no days in the log yet (the log runs through yesterday). Say so; never give a count for it.",
			[h.through, monday],
		);
	const through = h.through < wk.through ? h.through : wk.through;
	const partial = wk.daysElapsed < 7;
	const { label, lead } = weekWords(period, wk.from, wk.through, through, partial);
	const value = measure === "days" ? wk.daysTrained : wk.workouts;
	const items =
		measure === "days"
			? [
					{ label: "workouts", value: count(wk.workouts) },
					{ label: "work sets", value: count(wk.workSets) },
					{ label: "planned days hit", value: count(wk.plannedDaysHit) },
				]
			: [
					{ label: "days trained", value: count(wk.daysTrained) },
					{ label: "work sets", value: count(wk.workSets) },
				];
	return {
		card: {
			metric: measure === "days" ? "days trained" : "workouts",
			value,
			display: count(value),
			unit: measure === "days" ? { one: "day trained", other: "days trained" } : { one: "workout", other: "workouts" },
			window: { label, from: wk.from, to: wk.through, through, rolling: false, partial },
			exact: true,
			...(measure === "days" ? { target: { label: partial ? "planned so far" : "planned", value: wk.plannedDays, display: count(wk.plannedDays) } } : {}),
			items,
		},
		lead,
		...(measure === "days" && wk.plannedDays ? { more: `I'd planned ${wk.plannedDays} ${plural(wk.plannedDays, "day", "days")}${partial ? " so far" : ""}.` } : {}),
		facts: [wk.from, wk.through, through, h.through, wk.daysTrained, wk.workouts, wk.workSets, wk.plannedDays, wk.plannedDaysHit, wk.daysElapsed, `${wk.daysElapsed} days`, "7 days"],
		note: [
			`Calendar week, Monday to Sunday; the gym log runs through ${h.through} (yesterday), never today.`,
			`His plan is ${h.plan}; target is the planned days ${partial ? "so far" : "that week"}.`,
			...(partial ? [soFar("week")] : []),
		].join(" "),
	};
}

// CODE -------------------------------------------------------------------------
//
// The GitHub contribution calendar (commits, pull requests, issues and
// reviews, private repositories counted but never named), one count a day.
// The Data Worker's `contributions` sums the last N days through the last
// day stored, so a span that ends earlier is the difference of two sums.

const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

type Span = { contributions: number; active: number; busiest?: { date: string; contributions: number } | null };

/** The calendar from `from` through `last`, the last day stored. */
async function since(from: string, last: string, ctx: ToolContext): Promise<Span> {
	if (from > last) return { contributions: 0, active: 0, busiest: null };
	const { contributions, active, busiest } = await ctx.load(githubContributions, { days: daysBetween(from, last) + 1 });
	return { contributions, active, busiest };
}

/** The calendar from `from` to `to`: one sum when it runs to the last day
 *  stored (with the busiest day), else the difference of two. */
async function span(from: string, to: string, last: string, ctx: ToolContext): Promise<Span> {
	if (to >= last) return since(from, last, ctx);
	const [all, after] = await Promise.all([since(from, last, ctx), since(addDays(to, 1), last, ctx)]);
	return minus(all, after);
}

/** What's in `all` but not in `after`, its tail. */
const minus = (all: Span, after: Span): Span => ({ contributions: all.contributions - after.contributions, active: all.active - after.active });

async function code(measure: Measure, period: Period, ctx: ToolContext): Promise<Counted> {
	// The last day stored: a one-day read names it.
	const head = await ctx.load(githubContributions, { days: 1 });
	const last = head.through;
	if (!last) return none("My GitHub log is empty right now.", "No card: the Data Worker has no GitHub days stored. Say so; never give a count.");
	const rolling = period === "last_7_days" || period === "last_30_days";
	const len = period === "last_30_days" ? 30 : 7;
	const monday = mondayFor(period, ctx.today);
	// A rolling span ends on the last whole day: today, if stored, has only
	// the nightly read's first hours.
	const end = last >= ctx.today ? addDays(ctx.today, -1) : last;
	const from = rolling ? addDays(end, -(len - 1)) : monday;
	const to = rolling ? end : addDays(monday, 6);
	if (from > last)
		return none(
			`My GitHub log runs through ${shortDate(last)}, so there's nothing in it for ${period === "this_week" ? "this week yet" : `the week of ${shortDate(monday)}`}.`,
			"No card: the week has no days in the log yet. Say so; never give a count for it.",
			[last, monday],
		);
	const through = last < to ? last : to;
	// Not over while it runs to today: the nightly read has only its first hours.
	const partial = !rolling && (last < to || to >= ctx.today);
	// Like for like, for a rolling span: the same number of days just before.
	const [s, before] = await Promise.all([span(from, to, last, ctx), rolling ? span(addDays(from, -len), addDays(from, -1), last, ctx) : null]);
	const { label, lead } = rolling
		? { label: `the last ${len} days`, lead: `In the last ${len} days (${shortDate(from)} – ${shortDate(to)}),` }
		: weekWords(period, from, to, through, partial);
	const pick = (x: Span) => (measure === "days" ? x.active : x.contributions);
	const value = pick(s);
	const compare = before ? { label: `the ${len} days before`, value: pick(before), display: count(pick(before)), delta: value - pick(before) } : undefined;
	const items = [
		measure === "days" ? { label: "contributions", value: count(s.contributions) } : { label: "active days", value: count(s.active) },
		...(s.busiest ? [{ label: "busiest day", value: `${shortDate(s.busiest.date)} (${count(s.busiest.contributions)})` }] : []),
	];
	return {
		card: {
			metric: measure === "days" ? "active days" : "contributions",
			value,
			display: count(value),
			unit: measure === "days" ? { one: "active day", other: "active days" } : { one: "contribution", other: "contributions" },
			window: { label, from, to, through, rolling, partial },
			exact: true,
			...(compare ? { compare } : {}),
			items,
			href: "https://github.com/tatimblin",
		},
		lead,
		...(compare ? { more: compared(compare) } : {}),
		facts: [from, to, through, last, s.contributions, s.active, ...(s.busiest ? [s.busiest.date, s.busiest.contributions] : []), `${len} days`],
		note: [
			"GitHub's contribution calendar: commits, pull requests, issues and reviews, private repositories included. Call them contributions, not commits.",
			`The log is read once a day, early morning Pacific; its last day is ${last}${last === ctx.today ? ", which had barely begun" : ""}.`,
			...(rolling ? [`A rolling ${len} days ending on the last day stored, compared with the ${len} days before.`] : ["Calendar week, Monday to Sunday."]),
			...(partial ? [soFar("week")] : []),
		].join(" "),
	};
}

// BIKE -------------------------------------------------------------------------

async function bike(_: Measure, period: Period, ctx: ToolContext): Promise<Counted> {
	const key = period === "last_month" ? prevMonth(ctx.today.slice(0, 7)) : ctx.today.slice(0, 7);
	const b = await ctx.load(bikeMonths, { months: 3 });
	const i = b.series.findIndex((x) => x.month === key);
	const mo = b.series[i];
	if (!b.through || !mo || !mo.known)
		return none(
			period === "this_month" && b.through
				? `My ride log runs through ${shortDate(b.through)} and has nothing for ${monthLabel(key)} yet.`
				: `My ride log has nothing for ${monthLabel(key)}.`,
			"No card: the ride log has no rows for that month. Say so; never give a count for it.",
			[...(b.through ? [b.through] : []), monthLabel(key)],
		);
	const to = monthEnd(key);
	const through = mo.through ?? to;
	// Only the current month can be "so far".
	const partial = period === "this_month" && through < to;
	const from = mo.from ?? `${key}-01`;
	const exact = mo.exact;
	const label = period === "this_month" ? "this month" : "last month";
	const lead = !exact
		? `From ${shortDate(from)} to ${shortDate(through)},`
		: partial
			? `This month, through ${shortDate(through)},`
			: `In ${monthLabel(key)},`;
	// Like for like: a whole, exact month against the exact month before.
	const prev = b.series[i - 1];
	const compare =
		!partial && exact && prev?.known && prev.exact
			? { label: monthLabel(prev.month), value: prev.rides, display: count(prev.rides), delta: mo.rides - prev.rides }
			: undefined;
	return {
		card: {
			metric: "rides",
			value: mo.rides,
			display: count(mo.rides),
			unit: { one: "ride", other: "rides" },
			window: { label, from, to, through, rolling: false, partial },
			exact,
			...(compare ? { compare } : {}),
			items: [
				{ label: "miles", value: miles(mo.miles) },
				{ label: "hours", value: miles(mo.hours) },
			],
		},
		lead,
		...(compare ? { more: compared(compare) } : {}),
		facts: [key, monthLabel(key), from, to, through, b.through, mo.rides, miles(mo.miles), miles(mo.hours), mo.miles, mo.hours],
		note: [
			`Bay Wheels rides in a calendar month, from his ride log of daily lifetime totals; it runs through ${b.through}.`,
			...(partial ? [soFar("month")] : []),
			...(exact
				? []
				: [
						`The figure is NOT exactly ${monthLabel(key)}: it covers ${from} through ${through}, because the log has no row on the day ${mo.from ? `before ${from}` : `after ${through}`}. Say those dates, never call it the month's total, and never compare it with another month.`,
					]),
		].join(" "),
	};
}

// THE CAPABILITY ---------------------------------------------------------------

const ADAPTERS: Record<ActivitySource, (m: Measure, p: Period, ctx: ToolContext) => Promise<Counted>> = { gym, code, bike };

/** The template sentence: the lead, the count, then the rest. */
function activityText(r: Exclude<ActivityResult, None> | null): string {
	if (!r) return "I can't reach my activity data right now.";
	const say = SAY[r.source][r.measure]!;
	const partial = r.card.window.partial;
	const n = r.card.value;
	const head = `${r.lead} I${partial ? "'ve" : ""} ${partial ? say.perfect : say.past} ${r.card.display} ${plural(n, say.one, say.other)}.`;
	return [head, ...(r.more ? [r.more] : []), ...(r.card.exact === false ? ["That figure isn't exact: my log has gaps around it."] : [])].join(" ");
}

/** The counts it answers free, offered after each other: the same source's
 *  first (the gym's other week and its workouts), then the other sources'. */
const QUESTIONS: { label: string; input: { source: ActivitySource; measure: Measure; period: Period } }[] = [
	{ label: "how many days did you train this week?", input: { source: "gym", measure: "days", period: "this_week" } },
	{ label: "how many days did you train last week?", input: { source: "gym", measure: "days", period: "last_week" } },
	{ label: "how many workouts did you do this week?", input: { source: "gym", measure: "workouts", period: "this_week" } },
	{ label: "how many GitHub contributions this week?", input: { source: "code", measure: "contributions", period: "this_week" } },
	{ label: "how many GitHub contributions in the last 30 days?", input: { source: "code", measure: "contributions", period: "last_30_days" } },
	{ label: "how many bike rides this month?", input: { source: "bike", measure: "rides", period: "this_month" } },
];

export const activity = defineCapability({
	name: "activity",
	topic: "how often he does things",
	hint: "how many days I trained at the gym this week",
	route:
		"How many times or days he did something over a period (the gym this week, his GitHub commits lately, Bay Wheels rides this month or last) goes to activity, one call per count; Bay Wheels distances, weeks, other months and best days go to rides. A pair activity can't answer comes back refused with what it takes: fix it and call again, or say so.",
	description:
		"How many times Tristan did something over a period, as a count card. source \"gym\" (his Hevy workout log, Monday-to-Sunday weeks through yesterday; his plan is Tuesday to Saturday): measure \"days\" (days trained) or \"workouts\"; period \"this_week\" or \"last_week\". source \"code\" (his GitHub contribution calendar: commits, pull requests, issues, reviews): measure \"contributions\" or \"days\" (days with any); any week period, \"last_7_days\" and \"last_30_days\" being rolling. source \"bike\" (his Bay Wheels ride log): measure \"rides\", period \"this_month\" or \"last_month\" (calendar months). A pair the source can't answer is refused with the reason.",
	input: z
		.object({
			source: z.enum(SOURCES).describe("Where the count comes from: \"gym\" (Hevy workouts), \"code\" (GitHub contributions: commits, PRs and the like) or \"bike\" (Bay Wheels rides)."),
			measure: z
				.enum(MEASURES)
				.describe("What's counted: gym takes \"days\" (days trained) or \"workouts\"; code takes \"contributions\" or \"days\" (days with a contribution); bike takes \"rides\"."),
			period: z
				.enum(PERIODS)
				.describe("The period, from today's date: \"this_week\" (Monday on), \"last_week\", or (code only) the rolling \"last_7_days\" or \"last_30_days\", or (bike only) \"this_month\" or \"last_month\"."),
		})
		.strict(),
	trust: "own",
	sources: [hevyWeeks, githubContributions, bikeMonths],
	run: async ({ source, measure, period }, ctx) => {
		if (!MEASURES_OF[source].includes(measure)) throw new ToolRefusal(`${source} counts ${MEASURES_OF[source].join(" or ")}, not ${measure}.`);
		if (!PERIODS_OF[source].includes(period)) throw new ToolRefusal([`${source} answers ${PERIODS_OF[source].join(", ")} for now, not ${period}.`, ...(ELSEWHERE[source] ? [ELSEWHERE[source]] : [])].join(" "));
		return { source, measure, period, ...(await ADAPTERS[source](measure, period, ctx)) } as ActivityResult;
	},
	toModel: (r) => (r ? ("none" in r ? { card: null, note: r.note } : { card: r.card, ...(r.note ? { note: r.note } : {}) }) : null),
	facts: (r) => {
		if (!r) return [];
		const c = r.card;
		return [
			...r.facts,
			c.value,
			c.display,
			c.window.from,
			c.window.to,
			c.window.through,
			...(c.target ? [c.target.value, c.target.display] : []),
			...(c.compare ? [c.compare.value, c.compare.display, Math.abs(c.compare.delta)] : []),
			...(c.items ?? []).map((i) => i.value),
		];
	},
	toText: (r) => activityText(r),
	toWidget: (r) => (r ? tally.make({ name: SOURCE_NAME[r.source], title: `${SOURCE_TITLE[r.source]} · ${r.card.window.label}`, ...r.card }) : null),
	suggestions: [{ id: "activity.gym", label: QUESTIONS[0]!.label, input: QUESTIONS[0]!.input }],
	templates: [{ id: "activity.ask", parse: askedBy(QUESTIONS) }],
	followups: ({ source }) => [...QUESTIONS.filter((q) => q.input.source === source), ...QUESTIONS.filter((q) => q.input.source !== source)],
});
