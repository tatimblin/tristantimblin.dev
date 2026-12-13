// How many times Tristan did something over a period: days at the gym this
// week, and (as the sources join) rides, commits and plays. One tool for
// every count, `activity({ source, measure, period })`, drawn as one generic
// card, tally@1 (widgets/tally.ts). The model picks only closed enums; the
// server works out the period and says what the source really covered.
//
// Each source is an adapter below: it reads its data (the Data Worker over
// RPC, tools/data.ts) and returns a `Counted`: the card's data, the lead of
// the template sentence, the facts a reply may state, and a note for the
// model. A pair the source can't answer (gym commits, gym this month before
// the Data Worker has per-day data) is refused with the reason, so the model
// can call again.
//
// Part of the "rides" topic for now (`partOf`): it adds no link to the
// opening and no suggestion button, since the page's in-browser fallback
// can't reach the Data Worker.

import { z } from "zod";
import { defineCapability, ToolRefusal, type ToolContext } from "../core/capability";
import { count, shortDate } from "../core/format";
import { githubContributions, hevyWeeks, type HevyWeek } from "../tools/data";
import { tally } from "../widgets";
import { deltaWords, type TallyData } from "../widgets/tally";

export const SOURCES = ["gym", "code"] as const;
export type ActivitySource = (typeof SOURCES)[number];

export const MEASURES = ["days", "workouts", "contributions"] as const;
export type Measure = (typeof MEASURES)[number];

export const PERIODS = ["this_week", "last_week", "last_7_days", "last_30_days"] as const;
export type Period = (typeof PERIODS)[number];

/** The measures each source counts, its default first. */
export const MEASURES_OF: Record<ActivitySource, readonly Measure[]> = {
	gym: ["days", "workouts"],
	code: ["contributions", "days"],
};

/** The periods each source can answer today. */
export const PERIODS_OF: Record<ActivitySource, readonly Period[]> = {
	gym: ["this_week", "last_week"],
	code: ["this_week", "last_week", "last_7_days", "last_30_days"],
};

/** How a source is named on its card. */
const SOURCE_TITLE: Record<ActivitySource, string> = { gym: "gym", code: "GitHub" };

/** The card's name (its client renderer), by source. */
const SOURCE_NAME: Record<ActivitySource, string> = { gym: "hevy", code: "github" };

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
	| { none: string; facts: (string | number)[]; note: string };

export type ActivityResult = Counted & { source: ActivitySource; measure: Measure; period: Period };

// DATES ----------------------------------------------------------------------

const DAY_MS = 864e5;
const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
/** The Monday of a date's week. */
const mondayOf = (date: string) => addDays(date, -((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7));

// GYM --------------------------------------------------------------------------

const plural = (n: number, one: string, other: string) => (n === 1 ? one : other);

async function gym(measure: Measure, period: Period, ctx: ToolContext): Promise<Counted> {
	const monday = addDays(mondayOf(ctx.today), period === "last_week" ? -7 : 0);
	const h = await ctx.load(hevyWeeks, { weeks: 2 });
	const wk: HevyWeek | undefined = h.weeks.find((w) => w.from === monday);
	if (!wk || wk.daysElapsed === 0)
		return {
			none:
				period === "this_week"
					? `This week only began today, and my gym log runs through yesterday, so there's nothing in it yet.`
					: `My gym log has nothing for the week of ${shortDate(monday)}.`,
			facts: [h.through, monday],
			note: "No card: the week has no days in the log yet (the log runs through yesterday). Say so; never give a count for it.",
		};
	const through = h.through < wk.to ? h.through : wk.to;
	const partial = wk.daysElapsed < 7;
	const label = period === "this_week" ? "this week" : "last week";
	const lead = partial ? `This week, through ${shortDate(through)},` : `${period === "this_week" ? "This week" : "Last week"} (${shortDate(wk.from)} – ${shortDate(wk.to)}),`;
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
			window: { label, from: wk.from, to: wk.to, through, rolling: false, partial },
			exact: true,
			...(measure === "days" ? { target: { label: partial ? "planned so far" : "planned", value: wk.plannedDays } } : {}),
			items,
		},
		lead,
		...(measure === "days" && wk.plannedDays ? { more: `I'd planned ${wk.plannedDays} ${plural(wk.plannedDays, "day", "days")}${partial ? " so far" : ""}.` } : {}),
		facts: [wk.from, wk.to, through, h.through, wk.daysTrained, wk.workouts, wk.workSets, wk.plannedDays, wk.plannedDaysHit, wk.daysElapsed, `${wk.daysElapsed} days`, "7 days"],
		note: [
			`Calendar week, Monday to Sunday; the gym log runs through ${h.through} (yesterday), never today.`,
			`His plan is ${h.plan}; target is the planned days ${partial ? "so far" : "that week"}.`,
			...(partial ? ["The week isn't over: say \"so far\"."] : []),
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

type Span = { contributions: number; activeDays: number; busiest?: { date: string; contributions: number } | null };

/** The calendar from `from` through `last`, the last day stored. */
async function since(from: string, last: string, ctx: ToolContext): Promise<Span> {
	if (from > last) return { contributions: 0, activeDays: 0, busiest: null };
	const c = await ctx.load(githubContributions, { days: daysBetween(from, last) + 1 });
	return { contributions: c.contributions, activeDays: c.activeDays ?? 0, busiest: c.busiestDay ?? null };
}

/** The calendar from `from` to `to`: one sum when it runs to the last day
 *  stored (with the busiest day), else the difference of two. */
async function span(from: string, to: string, last: string, ctx: ToolContext): Promise<Span> {
	if (to >= last) return since(from, last, ctx);
	const [all, after] = await Promise.all([since(from, last, ctx), since(addDays(to, 1), last, ctx)]);
	return minus(all, after);
}

/** What's in `all` but not in `after`, its tail. */
const minus = (all: Span, after: Span): Span => ({ contributions: all.contributions - after.contributions, activeDays: all.activeDays - after.activeDays });

async function code(measure: Measure, period: Period, ctx: ToolContext): Promise<Counted> {
	// The last day stored: a one-day read names it.
	const head = await ctx.load(githubContributions, { days: 1 });
	const last = head.to;
	if (!last) return { none: "My GitHub log is empty right now.", facts: [], note: "No card: the Data Worker has no GitHub days stored. Say so; never give a count." };
	const rolling = period === "last_7_days" || period === "last_30_days";
	const len = period === "last_30_days" ? 30 : 7;
	const monday = addDays(mondayOf(ctx.today), period === "last_week" ? -7 : 0);
	// A rolling span ends on the last whole day: today, if stored, has only
	// the nightly read's first hours.
	const end = last >= ctx.today ? addDays(ctx.today, -1) : last;
	const from = rolling ? addDays(end, -(len - 1)) : monday;
	const to = rolling ? end : addDays(monday, 6);
	const week = period === "this_week" ? "This week" : "Last week";
	if (from > last)
		return {
			none: `My GitHub log runs through ${shortDate(last)}, so there's nothing in it for ${period === "this_week" ? "this week yet" : `the week of ${shortDate(monday)}`}.`,
			facts: [last, monday],
			note: "No card: the week has no days in the log yet. Say so; never give a count for it.",
		};
	const through = last < to ? last : to;
	// Not over while it runs to today: the nightly read has only its first hours.
	const partial = !rolling && (last < to || to >= ctx.today);
	// Like for like, for a rolling span: the same number of days just before.
	const [s, before] = await Promise.all([span(from, to, last, ctx), rolling ? span(addDays(from, -len), addDays(from, -1), last, ctx) : null]);
	const label = rolling ? `the last ${len} days` : week.toLowerCase();
	const lead = rolling
		? `In the last ${len} days (${shortDate(from)} – ${shortDate(to)}),`
		: partial
			? `${week}, through ${shortDate(through)},`
			: `${week} (${shortDate(from)} – ${shortDate(to)}),`;
	const pick = (x: Span) => (measure === "days" ? x.activeDays : x.contributions);
	const value = pick(s);
	const compare = before ? { label: `the ${len} days before`, value: pick(before), display: count(pick(before)), delta: value - pick(before) } : undefined;
	const items = [
		measure === "days" ? { label: "contributions", value: count(s.contributions) } : { label: "active days", value: count(s.activeDays) },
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
		...(compare ? { more: compare.delta ? `That's ${deltaWords(compare.delta, count)} than ${compare.label}.` : `That's the same as ${compare.label}.` } : {}),
		facts: [from, to, through, last, s.contributions, s.activeDays, ...(s.busiest ? [s.busiest.date, s.busiest.contributions] : []), `${len} days`],
		note: [
			"GitHub's contribution calendar: commits, pull requests, issues and reviews, private repositories included. Call them contributions, not commits.",
			`The log is read once a day, early morning Pacific; its last day is ${last}${last === ctx.today ? ", which had barely begun" : ""}.`,
			...(rolling ? [`A rolling ${len} days ending on the last day stored, compared with the ${len} days before.`] : ["Calendar week, Monday to Sunday."]),
			...(partial ? ["The week isn't over: say \"so far\"."] : []),
		].join(" "),
	};
}

// THE CAPABILITY ---------------------------------------------------------------

const ADAPTERS: Record<ActivitySource, (m: Measure, p: Period, ctx: ToolContext) => Promise<Counted>> = { gym, code };

/** The template sentence: the lead, the count, then the rest. */
export function activityText(r: ActivityResult | null): string {
	if (!r) return "I can't reach my activity data right now.";
	if ("none" in r) return r.none;
	const say = SAY[r.source][r.measure]!;
	const partial = r.card.window.partial;
	const n = r.card.value;
	const head = `${r.lead} I${partial ? "'ve" : ""} ${partial ? say.perfect : say.past} ${r.card.display} ${plural(n, say.one, say.other)}.`;
	return [head, ...(r.more ? [r.more] : []), ...(r.card.exact === false ? ["That figure isn't exact: my log has gaps around it."] : [])].join(" ");
}

export const activity = defineCapability({
	name: "activity",
	partOf: "rides",
	topic: "how often he does things",
	hint: "how many days I trained at the gym this week",
	description:
		"How many times Tristan did something over a period, as a count card. source \"gym\" (his Hevy workout log, Monday-to-Sunday weeks through yesterday; his plan is Tuesday to Saturday): measure \"days\" (days trained) or \"workouts\"; period \"this_week\" or \"last_week\". source \"code\" (his GitHub contribution calendar: commits, pull requests, issues, reviews): measure \"contributions\" or \"days\" (days with any); any period, \"last_7_days\" and \"last_30_days\" being rolling. A pair the source can't answer is refused with the reason.",
	input: z
		.object({
			source: z.enum(SOURCES).describe("Where the count comes from: \"gym\" (Hevy workouts) or \"code\" (GitHub contributions: commits, PRs and the like)."),
			measure: z
				.enum(MEASURES)
				.describe("What's counted: gym takes \"days\" (days trained) or \"workouts\"; code takes \"contributions\" or \"days\" (days with a contribution)."),
			period: z
				.enum(PERIODS)
				.describe("The period, from today's date: \"this_week\" (Monday on), \"last_week\", or (code only) the rolling \"last_7_days\" or \"last_30_days\"."),
		})
		.strict(),
	trust: "own",
	sources: [hevyWeeks, githubContributions],
	ttlSeconds: 300,
	run: async ({ source, measure, period }, ctx) => {
		if (!MEASURES_OF[source].includes(measure)) throw new ToolRefusal(`${source} counts ${MEASURES_OF[source].join(" or ")}, not ${measure}.`);
		if (!PERIODS_OF[source].includes(period)) throw new ToolRefusal(`${source} answers ${PERIODS_OF[source].join(", ")} for now, not ${period}.`);
		return { source, measure, period, ...(await ADAPTERS[source](measure, period, ctx)) } as ActivityResult;
	},
	toModel: (r) => (r ? ("none" in r ? { card: null, note: r.note } : { card: r.card, ...(r.note ? { note: r.note } : {}) }) : null),
	facts: (r) => {
		if (!r) return [];
		if ("none" in r) return r.facts;
		const c = r.card;
		return [
			...r.facts,
			c.value,
			c.display,
			c.window.from,
			c.window.to,
			c.window.through,
			...(c.target ? [c.target.value] : []),
			...(c.compare ? [c.compare.value, c.compare.display, Math.abs(c.compare.delta)] : []),
			...(c.items ?? []).map((i) => i.value),
		];
	},
	toText: (r) => activityText(r),
	toWidget: (r) => (r && !("none" in r) ? tally.make({ name: SOURCE_NAME[r.source], title: `${SOURCE_TITLE[r.source]} · ${r.card.window.label}`, ...r.card }) : null),
	suggestions: [],
});
