// Tristan's GitHub contribution calendar (commits, pull requests, issues and
// reviews, private repositories counted but never named), one count a day,
// through the Data Worker's github tools (src/sources/github.ts): one tool,
// `code({ measure, period })`, a count card (tally@1, counts.ts).
//
// The Data Worker's `contributions` sums the last N days through the last
// day stored, so a span that ends earlier is the difference of two sums.

import { z } from "zod";
import { askedBy, defineCapability, none, type ToolContext } from "../core/capability";
import { addDays } from "@whois/domain/time";
import { count, shortDate } from "@whois/chat-protocol/format";
import { githubContributions } from "../sources/github";
import { compared, countFacts, countModel, countText, countWidget, mondayFor, soFar, weekWords, type Counted, type Say } from "./counts";

const MEASURES = ["contributions", "days"] as const;
type Measure = (typeof MEASURES)[number];

const PERIODS = ["this_week", "last_week", "last_7_days", "last_30_days"] as const;
type Period = (typeof PERIODS)[number];

const SAY: Record<Measure, Say> = {
	contributions: { past: "made", perfect: "made", one: "contribution", other: "contributions" },
	days: { past: "was active on", perfect: "been active on", one: "day", other: "days" },
};

type CodeResult = Counted & { measure: Measure; period: Period };

const DAY_MS = 864e5;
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

/** The counts it answers free, offered after each other. */
const QUESTIONS: { label: string; input: { measure: Measure; period: Period } }[] = [
	{ label: "how many GitHub contributions this week?", input: { measure: "contributions", period: "this_week" } },
	{ label: "how many GitHub contributions in the last 30 days?", input: { measure: "contributions", period: "last_30_days" } },
	{ label: "how many days were you active on GitHub last week?", input: { measure: "days", period: "last_week" } },
];

export const codeCap = defineCapability({
	name: "code",
	topic: "how much he's been coding",
	hint: "how many GitHub contributions I've made lately",
	description:
		"How much Tristan has been coding, from his GitHub contribution calendar (commits, pull requests, issues, reviews), as a count card with the busiest day: contributions, or days with any, this or last calendar week or a rolling last 7 or 30 days.",
	input: z
		.object({
			measure: z.enum(MEASURES).default("contributions").describe('"contributions", or "days" (days with a contribution).'),
			period: z
				.enum(PERIODS)
				.default("this_week")
				.describe('From today\'s date: "this_week" (Monday on), "last_week", or the rolling "last_7_days" or "last_30_days".'),
		})
		.strict(),
	trust: "own",
	sources: [githubContributions],
	run: async ({ measure, period }, ctx): Promise<CodeResult> => ({ measure, period, ...(await code(measure, period, ctx)) }) as CodeResult,
	toModel: (r) => (r ? countModel(r) : null),
	facts: (r) => (r ? countFacts(r) : []),
	toText: (r) => (r ? countText(r, SAY[r.measure]) : "I can't reach my GitHub log right now."),
	toWidget: (r) => (r ? countWidget(r, "github", "GitHub") : null),
	suggestions: [{ id: "code.week", label: QUESTIONS[0]!.label, input: QUESTIONS[0]!.input }],
	templates: [{ id: "code.ask", parse: askedBy(QUESTIONS) }],
	followups: () => QUESTIONS,
});
