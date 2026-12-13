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
import { hevyWeeks, type HevyWeek } from "../tools/data";
import { tally } from "../widgets";
import type { TallyData } from "../widgets/tally";

export const SOURCES = ["gym"] as const;
export type ActivitySource = (typeof SOURCES)[number];

export const MEASURES = ["days", "workouts"] as const;
export type Measure = (typeof MEASURES)[number];

export const PERIODS = ["this_week", "last_week"] as const;
export type Period = (typeof PERIODS)[number];

/** The measures each source counts, its default first. */
export const MEASURES_OF: Record<ActivitySource, readonly Measure[]> = {
	gym: ["days", "workouts"],
};

/** The periods each source can answer today. */
export const PERIODS_OF: Record<ActivitySource, readonly Period[]> = {
	gym: ["this_week", "last_week"],
};

/** How a source is named on its card. */
const SOURCE_TITLE: Record<ActivitySource, string> = { gym: "gym" };

/** How each measure is said: its verb (past and perfect) and its noun. */
const SAY: Record<Measure, { past: string; perfect: string; one: string; other: string }> = {
	days: { past: "trained on", perfect: "trained on", one: "day", other: "days" },
	workouts: { past: "logged", perfect: "logged", one: "workout", other: "workouts" },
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

// THE CAPABILITY ---------------------------------------------------------------

const ADAPTERS: Record<ActivitySource, (m: Measure, p: Period, ctx: ToolContext) => Promise<Counted>> = { gym };

/** The template sentence: the lead, the count, then the rest. */
export function activityText(r: ActivityResult | null): string {
	if (!r) return "I can't reach my activity data right now.";
	if ("none" in r) return r.none;
	const say = SAY[r.measure];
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
		"How many times Tristan did something over a period, as a count card. source \"gym\" (his Hevy workout log, Monday-to-Sunday weeks through yesterday; his plan is Tuesday to Saturday): measure \"days\" (days trained) or \"workouts\". period \"this_week\" or \"last_week\". A pair the source can't answer is refused with the reason.",
	input: z
		.object({
			source: z.enum(SOURCES).describe("Where the count comes from: \"gym\" (Hevy workouts)."),
			measure: z.enum(MEASURES).describe("What's counted: gym takes \"days\" (days trained) or \"workouts\"."),
			period: z.enum(PERIODS).describe("The period, from today's date: \"this_week\" (Monday through yesterday) or \"last_week\"."),
		})
		.strict(),
	trust: "own",
	sources: [hevyWeeks],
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
	toWidget: (r) => (r && !("none" in r) ? tally.make({ name: r.source === "gym" ? "hevy" : r.source, title: `${SOURCE_TITLE[r.source]} · ${r.card.window.label}`, ...r.card }) : null),
	suggestions: [],
});
