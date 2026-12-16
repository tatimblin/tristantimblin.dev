// Tristan's lifting, from his Hevy log through the Data Worker's hevy tools
// (src/sources/hevy.ts): one tool, `lifting({ view, … })`, six views.
//
//   count     how many days trained or workouts in a week or month (tally@1)
//   weeks     how consistent: planned days hit a week, as columns (series@1)
//   focus     what he trains: the top muscle groups, or by region (list@1)
//   session   one workout, today's included: the muscle figure lit (body@1)
//   lately    how the gym is going: the homepage's figure and the last 4 weeks (body@1)
//   progress  an exercise's estimated max (body@1), or his main lifts' (series@1)
//
// The words are one short takeaway that leaves the figures to the card
// (a count says its figure, counts.ts); captions are dates only. Never clock times, workout titles or ids: the Data Worker's answers
// don't carry them.

import { z } from "zod";
import { body, calendar, list, series } from "@whois/chat-protocol/cards";
import type { BodyData } from "@whois/chat-protocol/cards/body";
import type { DayState } from "@whois/chat-protocol/cards/calendar";
import { count, listOf, monthLabel, shortDate } from "@whois/chat-protocol/format";
import { groupName } from "@whois/domain/hevy-figure";
import { addDays, mondayOf, monthEnd, prevMonth } from "@whois/domain/time";
import { askedBy, defineCapability, none, ToolRefusal, type None, type ToolContext } from "../core/capability";
import { countFacts, countModel, countText, countWidget, mondayFor, plural, soFar, weekWords, type Counted, type Say } from "./counts";
import { hevyLately, hevyMuscles, hevyProgress, hevySession, hevyWeeks, type HevyLately, type HevyProgress, type HevySession, type HevyWeek } from "../sources/hevy";

export const VIEWS = ["count", "weeks", "focus", "session", "lately", "progress"] as const;
type View = (typeof VIEWS)[number];

/** What the count view counts, and over which period. */
const MEASURES = ["days", "workouts"] as const;
type Measure = (typeof MEASURES)[number];
const PERIODS = ["this_week", "last_week", "this_month", "last_month"] as const;
type Period = (typeof PERIODS)[number];

/** The weeks each view takes, and its default. */
const WEEKS_OF: Partial<Record<View, { min: number; max: number; dflt: number }>> = {
	// One more is read: the week running now is left out.
	weeks: { min: 2, max: 25, dflt: 8 },
	focus: { min: 1, max: 12, dflt: 4 },
	progress: { min: 4, max: 52, dflt: 26 },
};

/** Planned days a week (Tuesday to Saturday): a column's room. */
const PLANNED = 5;

// WORDS ------------------------------------------------------------------------

/** 3.875 → "3.9", 4 → "4". */
const oneDecimal = (n: number) => String(Math.round(n * 10) / 10);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const weekday = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay();
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5);
/** "Dec 13 – Dec 16": a card's caption. */
const span = (from: string, to: string) => (from === to ? shortDate(from) : `${shortDate(from)} – ${shortDate(to)}`);

/** "today", "yesterday", "Saturday" (this past week), else "Dec 3". */
function dayWord(day: string, today: string): string {
	const ago = daysBetween(day, today);
	if (ago <= 0) return "today";
	if (ago === 1) return "yesterday";
	return ago < 7 ? DAY_NAMES[weekday(day)]! : shortDate(day);
}

/** Groups as a sentence names a session: legs and back as one. */
const PART: Record<string, string> = {
	quadriceps: "legs",
	hamstrings: "legs",
	glutes: "legs",
	calves: "legs",
	adductors: "legs",
	abductors: "legs",
	lats: "back",
	upper_back: "back",
	traps: "back",
};
/** ["quadriceps", "glutes", "lats"] → ["legs", "back"], in order. */
const partsOf = (groups: string[]) => [...new Set(groups.map((g) => PART[g] ?? groupName(g)))];
/** The groups that carried a day: two work sets or more, else every one. */
const carried = (groups: { group: string; sets: number }[]) => {
	const big = groups.filter((g) => g.sets >= 2);
	return (big.length ? big : groups).map((g) => g.group);
};

/** "Bench Press (Barbell)" → { label: "bench press", sub: "barbell" }. */
function liftName(title: string): { label: string; sub?: string } {
	const m = /^(.*?)\s*\(([^)]+)\)\s*$/.exec(title);
	return m ? { label: m[1]!.toLowerCase(), sub: m[2]!.toLowerCase() } : { label: title.toLowerCase() };
}
/** +30 → "+30 lb". */
const gainWords = (g: number) => `${g >= 0 ? "+" : "-"}${Math.abs(g)} lb`;
/** The window's words: "last 6 months", "last 12 weeks". */
const windowWords = (weeks: number) => (weeks === 26 ? "last 6 months" : weeks === 52 ? "last year" : `last ${weeks} weeks`);

/** Hevy groups by region, for focus by region. */
const REGION: Record<string, "legs" | "core"> = {
	quadriceps: "legs",
	hamstrings: "legs",
	glutes: "legs",
	calves: "legs",
	adductors: "legs",
	abductors: "legs",
	abdominals: "core",
	obliques: "core",
	lower_back: "core",
};
const NOT_BODY = new Set(["full_body", "cardio", "other"]);
const regionOf = (g: string) => REGION[g] ?? (NOT_BODY.has(g) ? "other" : "upper body");

// RESULTS ----------------------------------------------------------------------

type Exercise = HevyProgress["exercises"][number];

export type LiftingResult =
	| { view: "count"; measure: Measure; c: Exclude<Counted, None> }
	| { view: "weeks"; weeks: HevyWeek[]; perWeek: string; hit: number; planned: number; onPlan: number; plan: string }
	| { view: "focus"; by: "group" | "region"; days: number; from: string; through: string; rows: { name: string; sets: number; percent: number }[]; lightest: { name: string; sets: number; percent: number } | null }
	| { view: "session"; today: string; ago: number; s: NonNullable<HevySession["session"]> }
	| { view: "lately"; today: string; l: HevyLately & { through: string } }
	| { view: "progress"; from: string; through: string; weeks: number; one: Exercise | null; exercises: Exercise[] };

type Input = { view: View; exercise: string | null; weeks: number | null; ago: number; by: "group" | "region"; measure: Measure | null; period: Period | null };

const EMPTY = (note = "") => none("My gym log is empty right now.", `No card: the Data Worker has no gym log stored. Say so; never give a figure.${note}`);

// COUNT ------------------------------------------------------------------------

/** How each measure is said: the verb (past and perfect) and the noun. */
const SAY: Record<Measure, Say> = {
	days: { past: "trained on", perfect: "trained on", one: "day", other: "days" },
	workouts: { past: "logged", perfect: "logged", one: "workout", other: "workouts" },
};

/** Days trained or workouts in a calendar week: hevy `weeks`, through yesterday. */
async function weekCount(measure: Measure, period: Period, ctx: ToolContext): Promise<Counted> {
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
	return counted(measure, { label, lead, from: wk.from, to: wk.through, through, partial, unit: "week" }, wk, h.through, h.plan, [wk.daysElapsed, `${wk.daysElapsed} days`, "7 days"]);
}

/** Days trained or workouts in a calendar month: the days trained in hevy
 *  `weeks` around it, through yesterday. */
async function monthCount(measure: Measure, period: Period, ctx: ToolContext): Promise<Counted> {
	const key = period === "last_month" ? prevMonth(ctx.today.slice(0, 7)) : ctx.today.slice(0, 7);
	const from = `${key}-01`;
	const to = monthEnd(key);
	// The weeks from the one the month starts in to the one yesterday is in.
	const weeks = Math.min(26, Math.round((Date.parse(mondayOf(addDays(ctx.today, -1))) - Date.parse(mondayOf(from))) / (7 * 864e5)) + 1);
	const h = await ctx.load(hevyWeeks, { weeks });
	if (!h.through) return none("My gym log is empty right now.", "No card: the Data Worker has no gym log stored. Say so; never give a count.");
	if (h.through < from)
		return none(
			`This month only began today, and my gym log runs through yesterday, so there's nothing in it yet.`,
			"No card: the month has no days in the log yet (the log runs through yesterday). Say so; never give a count for it.",
			[h.through, monthLabel(key)],
		);
	if (h.weeks.some((w) => !w.days))
		return none("My gym log can't count by the month right now.", "No card: the Data Worker's weeks don't list their days yet. Say so; never give a month's count.", [monthLabel(key)]);
	const through = h.through < to ? h.through : to;
	const partial = through < to;
	const trained = h.weeks.flatMap((w) => w.days ?? []).filter((d) => d.day >= from && d.day <= through);
	const days = Array.from({ length: Math.round((Date.parse(through) - Date.parse(from)) / 864e5) + 1 }, (_, i) => addDays(from, i));
	const planned = days.filter((d) => PLAN_DAYS.has(weekday(d)));
	const on = new Set(trained.map((d) => d.day));
	const tally = {
		daysTrained: trained.length,
		workouts: trained.reduce((s, d) => s + d.workouts, 0),
		workSets: trained.reduce((s, d) => s + d.workSets, 0),
		plannedDays: planned.length,
		plannedDaysHit: planned.filter((d) => on.has(d)).length,
	};
	const label = period === "this_month" ? "this month" : "last month";
	const lead = partial ? `${period === "this_month" ? "This month" : `In ${monthLabel(key)}`}, through ${shortDate(through)},` : `In ${monthLabel(key)},`;
	return counted(measure, { label, lead, from, to, through, partial, unit: "month" }, tally, h.through, h.plan, [key, monthLabel(key), days.length, `${days.length} days`]);
}

/** Planned weekdays: Tuesday to Saturday. */
const PLAN_DAYS = new Set([2, 3, 4, 5, 6]);

type Tally = { daysTrained: number; workouts: number; workSets: number; plannedDays: number; plannedDaysHit: number };
type Span = { label: string; lead: string; from: string; to: string; through: string; partial: boolean; unit: "week" | "month" };

/** A week's or a month's tally as a count card. */
function counted(measure: Measure, w: Span, t: Tally, logThrough: string, plan: string, facts: (string | number)[]): Counted {
	const value = measure === "days" ? t.daysTrained : t.workouts;
	const items =
		measure === "days"
			? [
					{ label: "workouts", value: count(t.workouts) },
					{ label: "work sets", value: count(t.workSets) },
					{ label: "planned days hit", value: count(t.plannedDaysHit) },
				]
			: [
					{ label: "days trained", value: count(t.daysTrained) },
					{ label: "work sets", value: count(t.workSets) },
				];
	return {
		card: {
			metric: measure === "days" ? "days trained" : "workouts",
			value,
			display: count(value),
			unit: measure === "days" ? { one: "day trained", other: "days trained" } : { one: "workout", other: "workouts" },
			window: { label: w.label, from: w.from, to: w.to, through: w.through, rolling: false, partial: w.partial },
			exact: true,
			...(measure === "days" ? { target: { label: w.partial ? "planned so far" : "planned", value: t.plannedDays, display: count(t.plannedDays) } } : {}),
			items,
		},
		lead: w.lead,
		...(measure === "days" && t.plannedDays ? { more: `I'd planned ${t.plannedDays} ${plural(t.plannedDays, "day", "days")}${w.partial ? " so far" : ""}.` } : {}),
		facts: [w.from, w.to, w.through, logThrough, t.daysTrained, t.workouts, t.workSets, t.plannedDays, t.plannedDaysHit, ...facts],
		note: [
			`Calendar ${w.unit}${w.unit === "week" ? ", Monday to Sunday" : ""}; the gym log runs through ${logThrough} (yesterday), never today.`,
			`His plan is ${plan}; target is the planned days ${w.partial ? "so far" : `that ${w.unit}`}.`,
			...(w.partial ? [soFar(w.unit)] : []),
		].join(" "),
	};
}

/** The `weeks` whole calendar weeks before this one. */
async function weeksView(n: number, ctx: Parameters<Run>[1]): Promise<LiftingResult | None> {
	const h = await ctx.load(hevyWeeks, { weeks: n + 1 });
	if (!h.through) return EMPTY();
	const weeks = h.weeks.filter((w) => w.daysElapsed === 7).slice(-n);
	if (!weeks.length) return none("My gym log doesn't have a whole week in it yet.", "No card: no whole calendar week is logged yet. Say so.");
	const hit = weeks.reduce((s, w) => s + w.plannedDaysHit, 0);
	const planned = weeks.reduce((s, w) => s + w.plannedDays, 0);
	let onPlan = 0;
	for (const w of [...weeks].reverse()) {
		if (w.plannedDaysHit < w.plannedDays) break;
		onPlan++;
	}
	return { view: "weeks", weeks, perWeek: oneDecimal(weeks.reduce((s, w) => s + w.daysTrained, 0) / weeks.length), hit, planned, onPlan, plan: h.plan };
}

type Run = (input: Input, ctx: ToolContext) => Promise<LiftingResult | None>;

const run: Run = async (q, ctx) => {
	const range = WEEKS_OF[q.view];
	if ((q.measure !== null || q.period !== null) && q.view !== "count") throw new ToolRefusal('measure and period go only with view "count".');
	if (q.exercise !== null && q.view !== "progress") throw new ToolRefusal('exercise goes only with view "progress".');
	if (q.ago !== 0 && q.view !== "session") throw new ToolRefusal('ago goes only with view "session".');
	if (q.by !== "group" && q.view !== "focus") throw new ToolRefusal('by "region" goes only with view "focus".');
	if (q.weeks !== null && !range) throw new ToolRefusal(`view "${q.view}" takes no weeks.`);
	if (q.weeks !== null && range && (q.weeks < range.min || q.weeks > range.max))
		throw new ToolRefusal(`view "${q.view}" takes weeks from ${range.min} to ${range.max}, not ${q.weeks}.`);
	const weeks = q.weeks ?? range?.dflt ?? 0;

	if (q.view === "count") {
		const measure = q.measure ?? "days";
		const period = q.period ?? "this_week";
		const c = await (period.endsWith("_month") ? monthCount : weekCount)(measure, period, ctx);
		return "none" in c ? c : { view: "count", measure, c };
	}
	if (q.view === "weeks") return weeksView(weeks, ctx);

	if (q.view === "focus") {
		const m = await ctx.load(hevyMuscles, { days: weeks * 7 });
		if (!m.from || !m.through) return EMPTY();
		const groups = [...m.groups].filter((g) => g.sets > 0).sort((a, b) => b.sets - a.sets || a.group.localeCompare(b.group));
		if (!groups.length) return none(`I haven't trained in the last ${weeks * 7} days.`, "No card: no work sets in the window. Say so.", [weeks * 7]);
		const total = groups.reduce((s, g) => s + g.sets, 0);
		if (q.by === "region") {
			const by = new Map<string, number>();
			for (const g of groups) by.set(regionOf(g.group), (by.get(regionOf(g.group)) ?? 0) + g.sets);
			const rows = ["upper body", "legs", "core", "other"]
				.filter((r) => by.has(r) || r === "legs")
				.map((name) => ({ name, sets: Math.round((by.get(name) ?? 0) * 10) / 10, percent: Math.round(((by.get(name) ?? 0) / total) * 100) }));
			return { view: "focus", by: "region", days: weeks * 7, from: m.from, through: m.through, rows, lightest: null };
		}
		const rows = groups.map((g) => ({ name: groupName(g.group), sets: g.sets, percent: g.percent }));
		return { view: "focus", by: "group", days: weeks * 7, from: m.from, through: m.through, rows: rows.slice(0, 5), lightest: rows.length > 5 ? rows.at(-1)! : null };
	}

	if (q.view === "session") {
		const { session } = await ctx.load(hevySession, { ago: q.ago });
		if (!session)
			return q.ago === 0
				? EMPTY()
				: none("My gym log doesn't go back that far.", `No card: there's no workout ${q.ago} back from the newest. Say so.`, [q.ago]);
		return { view: "session", today: ctx.today, ago: q.ago, s: session };
	}

	if (q.view === "lately") {
		const l = await ctx.load(hevyLately, {});
		if (!l.through) return EMPTY();
		return { view: "lately", today: ctx.today, l: { ...l, through: l.through } };
	}

	const exercise = q.exercise?.trim() || null;
	const p = await ctx.load(hevyProgress, { ...(exercise ? { exercise } : { limit: 4 }), weeks });
	if (!p.from || !p.through) return EMPTY();
	if (p.unknown !== undefined)
		return none(`I don't have ${p.unknown} in my gym log.`, "No card: no exercise in his log goes by that name. Say so briefly; never guess a weight.", [p.unknown]);
	if (!p.exercises.length)
		return none(
			exercise ? `I haven't done ${exercise} in the ${windowWords(weeks)}.` : `My gym log has no weighted lifts in the ${windowWords(weeks)}.`,
			"No card: nothing logged for it in the window. Say so; never guess a weight.",
			[weeks, ...(exercise ? [exercise] : [])],
		);
	return { view: "progress", from: p.from, through: p.through, weeks, one: exercise ? p.exercises[0]! : null, exercises: p.exercises };
};

// TEXT -----------------------------------------------------------------------

/** "legs", "back and biceps": what a session worked. */
const sessionWords = (s: NonNullable<HevySession["session"]>) => {
	const primary = s.groups.filter((g) => g.role === "primary");
	return listOf(partsOf(carried(primary.length ? primary : s.groups)));
};

const NUMBER_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const numberWord = (n: number) => NUMBER_WORDS[n] ?? String(n);

/** "upper body", or "chest and shoulders": where lately's heat sits, by
 *  region when one has 60% of it. */
function latelyFocus(groups: HevyLately["groups"]): string | null {
	if (!groups.length) return null;
	const by = new Map<string, number>();
	for (const g of groups) by.set(regionOf(g.group), (by.get(regionOf(g.group)) ?? 0) + g.level);
	const total = [...by.values()].reduce((a, b) => a + b, 0);
	const [top, w] = [...by].sort((a, b) => b[1] - a[1])[0]!;
	return w / total >= 0.6 && top !== "other" ? top : listOf(groups.slice(0, 2).map((g) => groupName(g.group)));
}

/** "On plan two weeks running", "On plan last week", "11 of 18 planned days". */
const planWords = (l: HevyLately) =>
	l.weeksOnPlan >= 2 ? `On plan ${numberWord(l.weeksOnPlan)} weeks running` : l.weeksOnPlan === 1 ? "On plan last week" : `${l.plannedDaysHit} of ${l.plannedDays} planned days lately`;

/** The calendar's rows: a week each, labelled by its Monday ("Nov 30"), each day in its state. */
function latelyRows(l: HevyLately, today: string) {
	const rows: { label: string; cells: { state: DayState }[] }[] = [];
	for (let i = 0; i < l.days.length; i += 7) {
		const days = l.days.slice(i, i + 7);
		rows.push({
			label: shortDate(days[0]!.day),
			cells: days.map((d) => ({ state: d.trained ? "on" : d.day > today ? "future" : d.day === today ? "today" : d.planned ? "miss" : "off" })),
		});
	}
	return rows;
}

/** The peak weekly estimated max, and its best set. */
const peak = (e: Exercise) => Math.max(...e.weeks.map((w) => w.max));

export function liftingText(r: LiftingResult): string {
	switch (r.view) {
		case "count":
			return countText(r.c, SAY[r.measure]);
		case "weeks":
			return `${r.perWeek} days a week over the last ${r.weeks.length} weeks.`;
		case "focus":
			if (r.by === "region") return `Legs get ${r.rows.find((x) => x.name === "legs")!.percent}% of my sets.`;
			return `Mostly ${listOf(r.rows.slice(0, 3).map((x) => x.name))}.`;
		case "session": {
			const what = sessionWords(r.s);
			if (r.s.endedMinutesAgo !== null) return r.s.volume ? `Just finished ${what}: ${count(r.s.volume)} lb.` : `Just finished: ${what}.`;
			const when = dayWord(r.s.day, r.today);
			if (when === "today") return `Today was ${what}.`;
			// Not a planned day (Tuesday to Saturday): a rest day. Else he may yet go.
			const lead = r.ago === 0 ? ([0, 1].includes(weekday(r.today)) ? "Rest day today. " : "Nothing yet today. ") : "";
			return `${lead}${cap(when)} was ${what}.`;
		}
		case "lately": {
			if (r.l.record) return `${planWords(r.l)}, and a new ${liftName(r.l.record.name).label} best.`;
			const focus = latelyFocus(r.l.groups);
			return `${planWords(r.l)}${focus ? `, mostly ${focus}` : ""}.`;
		}
		case "progress": {
			if (r.one) return `Estimated ${peak(r.one)} lb, from ${r.one.best.weight} for ${r.one.best.reps}.`;
			const top = [...r.exercises].sort((a, b) => b.gain - a.gain)[0]!;
			return top.gain > 0 ? `${cap(liftName(top.name).label)} is up the most, ${gainWords(top.gain)}.` : "My lifts are holding steady.";
		}
	}
}

// CARDS ----------------------------------------------------------------------

function liftingWidget(r: LiftingResult) {
	switch (r.view) {
		case "count":
			return countWidget(r.c, "hevy", "gym");
		case "weeks":
			return series.make({
				name: "hevy",
				title: `gym · last ${r.weeks.length} weeks`,
				headline: { display: r.perWeek, unit: "days a week" },
				stats: [
					{ label: "planned days", display: `${r.hit}/${r.planned}` },
					{ label: "weeks on plan", display: String(r.onPlan) },
				],
				series: [{ label: "planned days hit", points: r.weeks.map((w) => ({ x: w.from, y: w.plannedDaysHit })) }],
				mode: "columns",
				target: PLANNED,
				caption: span(r.weeks[0]!.from, r.weeks.at(-1)!.through),
			});
		case "focus":
			return list.make({
				name: "hevy",
				title: r.by === "region" ? `gym · by region, last ${r.days} days` : `gym · last ${r.days} days`,
				items: [
					...r.rows.map((x) => ({ label: x.name, value: `${x.percent}%`, detail: `${oneDecimal(x.sets)} sets` })),
					...(r.lightest ? [{ label: `lightest: ${r.lightest.name}`, value: `${r.lightest.percent}%`, detail: `${oneDecimal(r.lightest.sets)} sets` }] : []),
				],
				caption: span(r.from, r.through),
			});
		case "session": {
			const { s } = r;
			const at = (role: "primary" | "secondary") => s.groups.filter((g) => g.role === role).map((g) => groupName(g.group));
			const when = dayWord(s.day, r.today);
			return body.make({
				name: "hevy",
				// "gym · today", "gym · saturday", "gym · dec 3".
				title: `gym · ${when.toLowerCase()}`,
				groups: s.groups.map((g) => ({ group: g.group, level: g.role === "primary" ? 1 : 0.55 })) as BodyData["groups"],
				legend: [
					...(at("primary").length ? [{ label: "worked", value: at("primary").join(", "), hot: true }] : []),
					...(at("secondary").length ? [{ label: "a little", value: at("secondary").join(", ") }] : []),
				],
				...(s.volume ? { headline: { display: count(s.volume), unit: "lb lifted" } } : {}),
				stats: [{ label: "work sets", display: String(s.workSets) }],
				...(s.endedMinutesAgo !== null ? { live: { endedMinutesAgo: Math.min(59, s.endedMinutesAgo) } } : {}),
				caption: shortDate(s.day),
			});
		}
		case "lately": {
			const { l } = r;
			const rows = latelyRows(l, r.today);
			const dates = span(l.days[0]?.day ?? l.through, l.through);
			return [
				// The figure says what's been worked; beside it only news: a new best.
				body.make({
					name: "hevy",
					title: "gym · worked lately",
					groups: l.groups,
					...(l.record
						? {
								headline: { display: String(l.record.max), unit: "lb" },
								legend: [{ label: "new best", value: `${liftName(l.record.name).label} · ${shortDate(l.record.day)}`, hot: true }],
							}
						: {}),
					caption: shortDate(l.through),
				}),
				...(rows.length
					? [
							calendar.make({
								name: "hevy",
								title: `gym · last ${rows.length} weeks`,
								rows,
								legend: [
									{ state: "on", label: "trained" },
									{ state: "miss", label: "missed" },
								],
								stats: [
									{ label: "planned days", display: `${l.plannedDaysHit}/${l.plannedDays}` },
									{ label: "weeks on plan", display: String(l.weeksOnPlan) },
								],
								caption: dates,
							}),
						]
					: []),
			];
		}
		case "progress": {
			if (r.one) {
				const e = r.one;
				const first = e.weeks[0]!;
				const last = e.weeks.at(-1)!;
				return body.make({
					name: "hevy",
					title: `gym · ${liftName(e.name).label}`,
					groups: [{ group: e.primary, level: 1 as const }, ...e.secondary.filter((g) => g !== e.primary).map((group) => ({ group, level: 0.55 as const }))].filter((g) =>
						/^[a-z][a-z_]*$/.test(g.group),
					),
					headline: { display: String(peak(e)), unit: "lb" },
					stats: [{ label: "best set", display: `${e.best.weight} × ${e.best.reps}` }, ...(e.weeks.length > 1 ? [{ label: `since ${shortDate(e.weeks[0]!.from)}`, display: gainWords(e.gain) }] : [])],
					line: { points: e.weeks.map((w) => ({ x: w.from, y: w.max })), from: String(first.max), to: String(last.max) },
					caption: span(first.from, r.through),
				});
			}
			return series.make({
				name: "hevy",
				title: `gym · lifts, ${windowWords(r.weeks)}`,
				series: r.exercises.map((e) => {
					const n = liftName(e.name);
					return {
						label: n.label,
						...(n.sub ? { sub: n.sub } : {}),
						points: e.weeks.map((w) => ({ x: w.from, y: w.max })),
						...(e.weeks.length > 1 ? { gain: { display: gainWords(e.gain), from: String(e.weeks[0]!.max), to: String(e.weeks.at(-1)!.max) } } : {}),
					};
				}),
				mode: "line",
				caption: span(r.from, r.through),
			});
		}
	}
}

// FACTS AND MODEL --------------------------------------------------------------

function liftingFacts(r: LiftingResult): (string | number)[] {
	switch (r.view) {
		case "count":
			return countFacts(r.c);
		case "weeks":
			return [
				r.perWeek,
				r.weeks.length,
				`${r.weeks.length} weeks`,
				r.hit,
				r.planned,
				`${r.hit}/${r.planned}`,
				r.onPlan,
				PLANNED,
				r.weeks[0]!.from,
				r.weeks.at(-1)!.through,
				...r.weeks.flatMap((w) => [w.from, w.daysTrained, w.plannedDaysHit, w.workouts]),
			];
		case "focus":
			return [r.days, `${r.days} days`, r.from, r.through, ...[...r.rows, ...(r.lightest ? [r.lightest] : [])].flatMap((x) => [x.name, x.percent, `${x.percent}%`, oneDecimal(x.sets)])];
		case "session":
			return [
				r.s.day,
				r.s.minutes,
				r.s.exercises,
				r.s.workSets,
				r.s.volume,
				count(r.s.volume),
				...(r.s.endedMinutesAgo !== null ? [r.s.endedMinutesAgo] : []),
				...r.s.groups.flatMap((g) => [groupName(g.group), g.sets]),
				...r.s.lifts.flatMap((l) => [l.name, l.sets]),
			];
		case "lately":
			return [
				r.l.through,
				// Each week's Monday: the calendar's rows.
				...r.l.days.filter((_, i) => i % 7 === 0).map((d) => d.day),
				r.l.weeks,
				`${r.l.weeks} weeks`,
				r.l.plannedDays,
				r.l.plannedDaysHit,
				`${r.l.plannedDaysHit}/${r.l.plannedDays}`,
				r.l.weeksOnPlan,
				numberWord(r.l.weeksOnPlan),
				...r.l.groups.map((g) => groupName(g.group)),
				...(r.l.record
					? [r.l.record.name, liftName(r.l.record.name).label, r.l.record.max, r.l.record.previous, r.l.record.day, r.l.record.max - r.l.record.previous, gainWords(r.l.record.max - r.l.record.previous)]
					: []),
			];
		case "progress":
			return [
				r.from,
				r.through,
				r.weeks,
				`${r.weeks} weeks`,
				...r.exercises.flatMap((e) => [
					e.name,
					liftName(e.name).label,
					peak(e),
					e.best.weight,
					e.best.reps,
					e.best.day,
					`${e.best.weight} × ${e.best.reps}`,
					e.gain,
					Math.abs(e.gain),
					gainWords(e.gain),
					...e.weeks.flatMap((w) => [w.from, w.max]),
				]),
			];
	}
}

function liftingModel(r: LiftingResult) {
	switch (r.view) {
		case "count":
			return { view: r.view, ...countModel(r.c) };
		case "weeks":
			return {
				view: r.view,
				plan: r.plan,
				daysPerWeek: Number(r.perWeek),
				plannedDaysHit: r.hit,
				plannedDays: r.planned,
				weeksOnPlanInARow: r.onPlan,
				weeks: r.weeks.map((w) => ({ from: w.from, daysTrained: w.daysTrained, workouts: w.workouts, plannedDaysHit: w.plannedDaysHit, plannedDays: w.plannedDays })),
				note: "Whole calendar weeks, Monday to Sunday, before this one. The card shows it: answer in one short line, don't list the weeks.",
			};
		case "focus":
			return {
				view: r.view,
				by: r.by,
				from: r.from,
				through: r.through,
				[r.by === "region" ? "regions" : "groups"]: r.rows,
				...(r.lightest ? { lightest: r.lightest } : {}),
				note: "Work sets by muscle group (an exercise's primary group in full, its secondaries half) and each one's share. The card lists them: one short line.",
			};
		case "session":
			return {
				view: r.view,
				today: r.today,
				session: r.s,
				note: [
					r.s.endedMinutesAgo !== null ? `It ended ${r.s.endedMinutesAgo} minutes ago: "just finished".` : r.s.day === r.today ? "It was today." : `It was on ${r.s.day}, not today.`,
					"Groups: primary is what it worked, secondary a little; volume is the total lb lifted (weight × reps over its weighted work sets). Never say a time of day. The card shows the muscles: one short line.",
				].join(" "),
			};
		case "lately":
			return {
				view: r.view,
				today: r.today,
				weeks: r.l.weeks,
				groups: r.l.groups,
				days: r.l.days,
				plannedDays: r.l.plannedDays,
				plannedDaysHit: r.l.plannedDaysHit,
				weeksOnPlan: r.l.weeksOnPlan,
				record: r.l.record,
				note: "How the gym is going: record, when not null, is a new all-time best estimated max (lb) from the last 14 days, over his previous best: worth a mention. groups are what he's worked recently, as the homepage's figure lights them (1 most, 0.55 some, 0.25 a little). days are the last few calendar weeks, his plan Tuesday to Saturday; plannedDaysHit counts planned days through yesterday, and today once trained. weeksOnPlan: whole weeks in a row with every planned day hit. One short line.",
			};
		case "progress":
			return {
				view: r.view,
				from: r.from,
				through: r.through,
				exercises: r.exercises.map((e) => ({ ...e, estimatedMax: peak(e) })),
				note: "Estimated one-rep max (Epley, sets of 12 reps or fewer), the best a week, in lb; estimatedMax is the window's peak, best the set it came from. Call it an estimated max, stated as given. One short line.",
			};
	}
}

// QUESTIONS --------------------------------------------------------------------

type Q = { label: string; input: Partial<Input> & { view: View } };

/** The questions it answers free, each by its exact label. */
const Q_LATELY: Q = { label: "how's the gym going?", input: { view: "lately" } };
const Q_WEEKS: Q = { label: "how consistent have you been at the gym?", input: { view: "weeks" } };
const Q_FOCUS: Q = { label: "what have you been training?", input: { view: "focus" } };
const Q_LEGS: Q = { label: "do you skip leg day?", input: { view: "focus", by: "region" } };
const Q_TODAY: Q = { label: "what did you do at the gym today?", input: { view: "session" } };
const Q_BEFORE: Q = { label: "and the workout before that?", input: { view: "session", ago: 1 } };
const Q_LIFTS: Q = { label: "how are your lifts going?", input: { view: "progress" } };
const countQ = (label: string, measure: Measure, period: Period): Q => ({ label, input: { view: "count", measure, period } });
/** The counts, the same measure's other periods first. */
const COUNT_QUESTIONS: Q[] = [
	countQ("how many days did you train this week?", "days", "this_week"),
	countQ("how many days did you train last week?", "days", "last_week"),
	countQ("how many days did you train this month?", "days", "this_month"),
	countQ("how many days did you train last month?", "days", "last_month"),
	countQ("how many workouts did you do this week?", "workouts", "this_week"),
	countQ("how many workouts did you do this month?", "workouts", "this_month"),
];
/** "what's your bench?": the aliases the Data Worker knows, and the title each means. */
const LIFT_QUESTIONS: { alias: string; title: string; q: Q }[] = [
	["bench", "bench press (barbell)"],
	["squat", "squat (barbell)"],
	["deadlift", "deadlift (barbell)"],
].map(([alias, title]) => ({ alias: alias!, title: title!, q: { label: `what's your ${alias}?`, input: { view: "progress", exercise: alias! } } }));
const QUESTIONS: Q[] = [Q_LATELY, Q_WEEKS, Q_FOCUS, Q_LEGS, Q_TODAY, Q_BEFORE, Q_LIFTS, ...LIFT_QUESTIONS.map((l) => l.q), ...COUNT_QUESTIONS];

/** "what's your bench?", "what is your ohp", "what's your overhead press max?". */
const LIFT_ASKED = /^what(?:'s| is) your (bench|squat|deadlift|ohp|overhead press)(?: max)?$/i;

export const lifting = defineCapability({
	name: "lifting",
	topic: "how his lifting is going",
	hint: "how my lifting is going",
	description:
		"Everything about Tristan's lifting at the gym, from his Hevy log, one card per view. count: how many days he trained (measure \"days\") or workouts he logged (\"workouts\") this or last calendar week or month (period), through yesterday, against his plan. weeks: whole calendar weeks before this one (weeks, 2 to 25, default 8): days trained a week, planned days hit (his plan is Tuesday to Saturday) and weeks on plan in a row. focus: work sets by muscle group over the last weeks (1 to 12, default 4), the top five and the lightest; by \"region\" for upper body, legs and core. session: one workout, ago 0 the newest (today's included once saved, \"just finished\" within the hour), 1 the one before; its muscles, work sets and total lb lifted. lately: how the gym is going: what he's worked recently (as his homepage's muscle figure), any new best estimated max in the last 14 days, the last 4 calendar weeks day by day against his plan, planned days hit and weeks on plan in a row. progress: estimated one-rep max a week in lb over weeks (4 to 52, default 26); exercise names one lift (\"bench\", \"squat\", \"deadlift\", \"ohp\" or a Hevy title like \"Lat Pulldown (Cable)\"), null for his four most trained. Never clock times.",
	input: z
		.object({
			view: z.enum(VIEWS).describe('"count" (days or workouts in a week or month), "weeks" (consistency), "focus" (what he trains), "session" (one workout), "lately" (how the gym is going) or "progress" (estimated max by week).'),
			exercise: z.string().min(1).max(60).nullable().default(null).describe('progress only: one lift by name ("bench", "squat", "deadlift", "ohp", or a Hevy title); null for his main lifts.'),
			weeks: z.number().int().min(1).max(52).nullable().default(null).describe("How many weeks back: weeks 2 to 25, focus 1 to 12, progress 4 to 52; null for the view's default. Not for session or lately."),
			ago: z.number().int().min(0).max(30).default(0).describe("session only: 0 the newest workout, 1 the one before, and so on."),
			by: z.enum(["group", "region"]).default("group").describe('focus only: "group" (muscle groups) or "region" (upper body, legs, core).'),
			measure: z.enum(MEASURES).nullable().default(null).describe('count only: "days" (days trained) or "workouts"; null for days.'),
			period: z.enum(PERIODS).nullable().default(null).describe('count only, from today\'s date: "this_week" (Monday on), "last_week", "this_month" or "last_month"; null for this week.'),
		})
		.strict(),
	trust: "own",
	sources: [hevyWeeks, hevyMuscles, hevySession, hevyLately, hevyProgress],
	run: (input, ctx) => run(input, ctx),
	toModel: (r) => (r ? ("none" in r ? { card: null, note: r.note } : liftingModel(r)) : null),
	facts: (r) => (r ? liftingFacts(r) : []),
	toText: (r) => (r ? liftingText(r) : "I can't reach my gym log right now."),
	toWidget: (r) => (r ? liftingWidget(r) : null),
	suggestions: [{ id: "lifting.gym", label: Q_LATELY.label, input: Q_LATELY.input }],
	examples: ["how consistent have you been at the gym?", "do you skip leg day?", "what's your bench?"],
	templates: [
		{ id: "lifting.ask", parse: askedBy(QUESTIONS.map((q) => ({ label: q.label, input: q.input }))) },
		{
			id: "lifting.lift",
			parse: (q) => {
				const m = LIFT_ASKED.exec(q);
				return m ? { view: "progress" as const, exercise: m[1]!.toLowerCase() } : null;
			},
		},
	],
	// Stay on lifting: the views not just asked, an exercise's neighbours.
	followups: (q, r) => {
		const ask = (x: Q) => ({ label: x.label, input: x.input });
		const lifts = (except: string | null) => LIFT_QUESTIONS.filter((l) => l.title !== except && l.alias !== except).map((l) => ask(l.q));
		switch (q.view) {
			case "count":
				return [...COUNT_QUESTIONS.filter((x) => x.input.measure === (q.measure ?? "days")), ...COUNT_QUESTIONS, Q_WEEKS, Q_LATELY].map(ask);
			case "weeks":
				return [ask(Q_FOCUS), ask(Q_LATELY), ask(Q_LIFTS)];
			case "focus":
				return q.by === "region" ? [ask(Q_FOCUS), ask(Q_LIFTS)] : [ask(Q_LEGS), ask(Q_LIFTS), ask(Q_LATELY)];
			case "session":
				return [...(q.ago === 0 && r ? [ask(Q_BEFORE)] : []), ask(Q_LATELY), ask(Q_WEEKS)];
			case "lately":
				return [ask(Q_TODAY), ask(Q_FOCUS), ask(Q_LIFTS)];
			case "progress": {
				const one = r && r.view === "progress" && r.one ? r.one.name.toLowerCase() : (q.exercise?.toLowerCase() ?? null);
				return q.exercise ? [...lifts(one), ask(Q_LIFTS)] : lifts(null);
			}
		}
	},
});
