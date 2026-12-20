// Tristan's lifting, from his Hevy log through the Data Worker's hevy tools
// (src/sources/hevy.ts): five views, each the model's verb call.
//
//   lately    stats workouts by day: how the gym is going and how consistent, the homepage's figure and the last 4 weeks (body@1, calendar@1)
//   today     now: today's workout once saved, else that weekday's usual (body@1); once done, or on a rest day, the next planned day's usual too
//   session   list newest: one workout, the muscle figure lit, its title, time and any new best (body@1)
//   focus     stats focus by group or region: what he trains (list@1)
//   progress  find: an exercise's estimated max (body@1); stats e1rm by week: his main lifts' (series@1)
//
// The words are one short takeaway that leaves the figures to the card;
// captions are dates only. Never clock times or ids.

import { z } from "zod";
import { body, calendar, list, series } from "@whois/chat-protocol/cards";
import type { BodyData } from "@whois/chat-protocol/cards/body";
import type { DayState } from "@whois/chat-protocol/cards/calendar";
import { count, listOf, shortDate } from "@whois/chat-protocol/format";
import { isPlanned, nextPlanned, PLAN, weekdayOf } from "@whois/domain/hevy";
import { groupName } from "@whois/domain/hevy-figure";
import { mondayOf } from "@whois/domain/time";
import { askedBy, defineCapability, none, ToolRefusal, type None, type ToolContext } from "../core/capability";
import { hevyLately, hevyMuscles, hevyProgress, hevySession, type HevyLately, type HevyProgress, type HevySession } from "../sources/hevy";

export const VIEWS = ["lately", "today", "session", "focus", "progress"] as const;
type View = (typeof VIEWS)[number];

/** Progress's window: 26 weeks, "last 6 months". */
const PROGRESS_WEEKS = 26;
const WINDOW = "last 6 months";

// WORDS ------------------------------------------------------------------------

/** 3.875 → "3.9", 4 → "4". */
const oneDecimal = (n: number) => String(Math.round(n * 10) / 10);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5);
/** "Dec 13 – Dec 16": a card's caption. */
const span = (from: string, to: string) => (from === to ? shortDate(from) : `${shortDate(from)} – ${shortDate(to)}`);

/** "today", "yesterday", "Saturday" (this past week), else "Dec 3". */
function dayWord(day: string, today: string): string {
	const ago = daysBetween(day, today);
	if (ago <= 0) return "today";
	if (ago === 1) return "yesterday";
	return ago < 7 ? DAY_NAMES[weekdayOf(day)]! : shortDate(day);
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
/** Hevy groups that aren't muscles: never named as what a workout worked. */
const NOT_BODY = new Set(["full_body", "cardio", "other"]);
const muscles = <T extends { group: string }>(groups: T[]) => groups.filter((g) => !NOT_BODY.has(g.group));
const regionOf = (g: string) => REGION[g] ?? (NOT_BODY.has(g) ? "other" : "upper body");

// RESULTS ----------------------------------------------------------------------

type Exercise = HevyProgress["exercises"][number];
type Session = NonNullable<HevySession["session"]>;

/** The next planned day after today ("Tuesday"), and his usual workout on
 *  that weekday (the newest he's saved on one), or null when he's never
 *  trained on it. A plan, never a workout done. */
export type Next = { day: string; usual: Session | null };

export type LiftingResult =
	| { view: "focus"; by: "group" | "region"; days: number; from: string; through: string; rows: { name: string; sets: number; percent: number }[]; lightest: { name: string; sets: number; percent: number } | null }
	/** `next` only from view today, once today's is saved: what "what's next?" asks then. */
	| { view: "session"; today: string; s: Session; next?: Next }
	/** today, a rest day with nothing saved: no card, the next planned day's usual. */
	| { view: "rest"; today: string; next: Next }
	/** today, nothing saved yet: the newest workout on today's weekday, his usual. */
	| { view: "usual"; today: string; s: Session }
	| { view: "lately"; today: string; l: HevyLately & { through: string } }
	| { view: "progress"; from: string; through: string; weeks: number; one: Exercise | null; exercises: Exercise[] };

type Input = { view: View; exercise: string | null; weeks: number | null; by: "group" | "region" | null };

const EMPTY = (note = "") => none("My gym log is empty right now.", `No card: the Data Worker has no gym log stored.${note}`);

type Run = (input: Input, ctx: ToolContext) => Promise<LiftingResult | None>;

const run: Run = async (q, ctx) => {
	const by = q.by ?? "group";
	if (q.exercise !== null && q.view !== "progress") throw new ToolRefusal('exercise goes only with view "progress".');
	if (by !== "group" && q.view !== "focus") throw new ToolRefusal('by "region" goes only with view "focus".');
	if (q.weeks !== null && q.view !== "focus") throw new ToolRefusal(`view "${q.view}" takes no weeks.`);
	const weeks = q.view === "focus" ? (q.weeks ?? 4) : PROGRESS_WEEKS;

	if (q.view === "focus") {
		const m = await ctx.load(hevyMuscles, { days: weeks * 7 });
		if (!m.from || !m.through) return EMPTY();
		const groups = [...m.groups].filter((g) => g.sets > 0).sort((a, b) => b.sets - a.sets || a.group.localeCompare(b.group));
		if (!groups.length) return none(`I haven't trained in the last ${weeks * 7} days.`, "No card: no work sets in the window.", [weeks * 7]);
		const total = groups.reduce((s, g) => s + g.sets, 0);
		if (by === "region") {
			const sums = new Map<string, number>();
			for (const g of groups) sums.set(regionOf(g.group), (sums.get(regionOf(g.group)) ?? 0) + g.sets);
			const rows = ["upper body", "legs", "core", "other"]
				.filter((r) => sums.has(r) || r === "legs")
				.map((name) => ({ name, sets: Math.round((sums.get(name) ?? 0) * 10) / 10, percent: Math.round(((sums.get(name) ?? 0) / total) * 100) }));
			return { view: "focus", by: "region", days: weeks * 7, from: m.from, through: m.through, rows, lightest: null };
		}
		const rows = groups.map((g) => ({ name: groupName(g.group), sets: g.sets, percent: g.percent }));
		return { view: "focus", by: "group", days: weeks * 7, from: m.from, through: m.through, rows: rows.slice(0, 5), lightest: rows.length > 5 ? rows.at(-1)! : null };
	}

	if (q.view === "session") {
		const { session } = await ctx.load(hevySession, { ago: 0 });
		return session ? { view: "session", today: ctx.today, s: session } : EMPTY();
	}

	if (q.view === "today") {
		// The newest on today's weekday: today's once saved, else his usual.
		// Once today's is done, or on a rest day, "what's next?" means the next
		// planned day, so that day's usual comes along: without it the model
		// had only today's finished workout and said there was no next one.
		const day = DAY_NAMES[weekdayOf(ctx.today)]!;
		const { session } = await ctx.load(hevySession, { weekday: weekdayOf(ctx.today) });
		const next = async (): Promise<Next> => {
			const on = nextPlanned(ctx.today);
			const { session: usual } = await ctx.load(hevySession, { weekday: weekdayOf(on) });
			return { day: DAY_NAMES[weekdayOf(on)]!, usual };
		};
		if (session?.day === ctx.today) return { view: "session", today: ctx.today, s: session, next: await next() };
		if (!isPlanned(ctx.today)) return { view: "rest", today: ctx.today, next: await next() };
		if (!session) return none(`I don't have a usual ${day} workout yet.`, `No card: his log has no workout on a ${day}.`, [day]);
		return { view: "usual", today: ctx.today, s: session };
	}

	if (q.view === "lately") {
		const l = await ctx.load(hevyLately, {});
		if (!l.through) return EMPTY();
		return { view: "lately", today: ctx.today, l: { ...l, through: l.through } };
	}

	const exercise = q.exercise?.trim() || null;
	const p = await ctx.load(hevyProgress, { ...(exercise ? { exercise } : { limit: 4 }), weeks });
	if (!p.from || !p.through) return EMPTY();
	if (p.unknown !== undefined || !p.exercises.length)
		return none(
			exercise ? `I haven't done ${exercise} lately.` : `My gym log has no weighted lifts in the ${WINDOW}.`,
			"No card: none of his lifts lately goes by that name.",
			[weeks, ...(exercise ? [exercise] : [])],
		);
	return { view: "progress", from: p.from, through: p.through, weeks, one: exercise ? p.exercises[0]! : null, exercises: p.exercises };
};

// TEXT -----------------------------------------------------------------------

/** "legs", "back and biceps": what a session worked. */
const sessionWords = (s: NonNullable<HevySession["session"]>) => {
	const primary = muscles(s.groups).filter((g) => g.role === "primary");
	return listOf(partsOf(carried(primary.length ? primary : muscles(s.groups))));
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

/** This calendar week so far: days trained, and planned days through yesterday (today once trained). */
function thisWeek(l: HevyLately, today: string) {
	const days = l.days.filter((d) => d.day >= mondayOf(today) && d.day <= today);
	return { daysTrained: days.filter((d) => d.trained).length, plannedSoFar: days.filter((d) => d.planned && (d.day < today || d.trained)).length };
}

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

/** "a new squat best": a session's news. */
const bestWords = (s: Session) => (s.best ? `a new ${liftName(s.best.name).label} best` : null);
/** "Thursday" for the usual's weekday. */
const dayName = (s: Session) => DAY_NAMES[weekdayOf(s.day)]!;
/** "Next up is Tuesday, usually chest and triceps.": by its muscles, never
 *  its title, a routine name that may name another weekday ("Mon · Lower A"). */
const nextWords = (n: Next) => (n.usual ? `Next up is ${n.day}, usually ${sessionWords(n.usual)}.` : `Next up is ${n.day}.`);

export function liftingText(r: LiftingResult): string {
	switch (r.view) {
		case "focus":
			if (r.by === "region") return `Legs get ${r.rows.find((x) => x.name === "legs")!.percent}% of my sets.`;
			return `Mostly ${listOf(r.rows.slice(0, 3).map((x) => x.name))}.`;
		case "session": {
			const what = sessionWords(r.s);
			const news = bestWords(r.s) ? `, and ${bestWords(r.s)}` : "";
			const after = r.next ? ` ${nextWords(r.next)}` : "";
			if (r.s.endedMinutesAgo !== null) return r.s.volume ? `Just finished ${what}: ${count(r.s.volume)} lb${news}.${after}` : `Just finished ${what}${news}.${after}`;
			const when = dayWord(r.s.day, r.today);
			if (when === "today") return `Today was ${what}${news}.${after}`;
			// Not a planned day: a rest day. Else he may yet go.
			const lead = isPlanned(r.today) ? "Nothing yet today. " : "Rest day today. ";
			return `${lead}${cap(when)} was ${what}${news}.`;
		}
		case "usual":
			return `${dayName(r.s)}s are usually ${r.s.title ?? sessionWords(r.s)}.`;
		case "rest":
			return `Rest day today. ${nextWords(r.next)}`;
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

/** A workout's figure: primary groups lit, secondaries half; the legend says which. */
const workoutFigure = (s: Session, hot: string) => {
	const at = (role: "primary" | "secondary") => muscles(s.groups).filter((g) => g.role === role).map((g) => groupName(g.group));
	return {
		groups: s.groups.map((g) => ({ group: g.group, level: g.role === "primary" ? 1 : 0.55 })) as BodyData["groups"],
		legend: [
			...(at("primary").length ? [{ label: hot, value: at("primary").join(", "), hot: true }] : []),
			...(at("secondary").length ? [{ label: "a little", value: at("secondary").join(", ") }] : []),
		],
	};
};
/** " · leg day": a workout's title in a card's. */
const titled = (s: Session) => (s.title ? ` · ${s.title.toLowerCase()}` : "");

export function liftingWidget(r: LiftingResult) {
	switch (r.view) {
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
			const fig = workoutFigure(s, "worked");
			return body.make({
				name: "hevy",
				// "gym · today · leg day", "gym · saturday", "gym · dec 3".
				title: `gym · ${dayWord(s.day, r.today).toLowerCase()}${titled(s)}`,
				groups: fig.groups,
				legend: [...fig.legend, ...(s.best ? [{ label: "new best", value: `${liftName(s.best.name).label} ${s.best.max} lb`, hot: true }] : [])],
				...(s.volume ? { headline: { display: count(s.volume), unit: "lb lifted" } } : {}),
				stats: [{ label: "work sets", display: String(s.workSets) }, ...(s.minutes ? [{ label: "time", display: `${s.minutes} min` }] : [])],
				...(s.endedMinutesAgo !== null ? { live: { endedMinutesAgo: Math.min(59, s.endedMinutesAgo) } } : {}),
				caption: shortDate(s.day),
			});
		}
		case "rest":
			// A rest day draws nothing: the next day's usual is words only.
			return null;
		case "usual": {
			// His usual for the weekday, not done: "usually" over its muscles, its date under.
			const fig = workoutFigure(r.s, "usually");
			return body.make({ name: "hevy", title: `gym · ${dayName(r.s).toLowerCase()}s${titled(r.s)}`, ...fig, caption: shortDate(r.s.day) });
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
				title: `gym · lifts, ${WINDOW}`,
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

/** What a reply may say of one workout: its day, title, figures, groups and lifts. */
const sessionFacts = (s: Session): (string | number)[] => [
	s.day,
	...(s.title ? [s.title] : []),
	s.minutes,
	`${s.minutes} min`,
	s.exercises,
	s.workSets,
	s.volume,
	count(s.volume),
	...(s.endedMinutesAgo !== null ? [s.endedMinutesAgo] : []),
	...s.groups.flatMap((g) => [groupName(g.group), g.sets]),
	...s.lifts.flatMap((l) => [l.name, l.sets]),
	...(s.best ? [s.best.name, liftName(s.best.name).label, s.best.max, s.best.previous, `${s.best.max} lb`, s.best.max - s.best.previous] : []),
];

/** What a reply may say of the next planned day: its name and date, and its usual's words. */
const nextFacts = (n: Next, today: string): (string | number)[] => [n.day, `${n.day}s`, nextPlanned(today), ...(n.usual ? [sessionWords(n.usual), ...sessionFacts(n.usual)] : [])];

/** The model's note on the next planned day: a plan, never a workout done. */
const nextNote = (n: Next, today: string) =>
	n.usual
		? `What's next: his next planned day is ${n.day} (${nextPlanned(today)}); his usual ${n.day} workout is next.usual, his last one on a ${n.day} (${n.usual.day}): planned, not done. Its title is his routine's name in Hevy and doesn't say which day he does it.`
		: `What's next: his next planned day is ${n.day} (${nextPlanned(today)}); his log has no ${n.day} workout yet, so there's no usual one to name.`;

function liftingFacts(r: LiftingResult): (string | number)[] {
	switch (r.view) {
		case "focus":
			return [r.days, `${r.days} days`, r.from, r.through, ...[...r.rows, ...(r.lightest ? [r.lightest] : [])].flatMap((x) => [x.name, x.percent, `${x.percent}%`, oneDecimal(x.sets)])];
		case "session":
			return [...sessionFacts(r.s), ...(r.next ? nextFacts(r.next, r.today) : [])];
		case "usual":
			return [...sessionFacts(r.s), dayName(r.s), `${dayName(r.s)}s`];
		case "rest":
			return [DAY_NAMES[weekdayOf(r.today)]!, ...nextFacts(r.next, r.today)];
		case "lately": {
			const w = thisWeek(r.l, r.today);
			return [
				w.daysTrained,
				`${w.daysTrained} ${w.daysTrained === 1 ? "day" : "days"}`,
				w.plannedSoFar,
				`${w.plannedSoFar} ${w.plannedSoFar === 1 ? "day" : "days"}`,
				r.l.through,
				// Each week's Monday (the calendar's rows) and each day trained.
				...r.l.days.filter((d, i) => i % 7 === 0 || d.trained).map((d) => d.day),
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
		}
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
		case "focus":
			return {
				view: r.view,
				by: r.by,
				from: r.from,
				through: r.through,
				[r.by === "region" ? "regions" : "groups"]: r.rows,
				...(r.lightest ? { lightest: r.lightest } : {}),
				note: "Work sets by muscle group (an exercise's primary group in full, its secondaries half) and each one's share.",
			};
		case "session":
			return {
				view: r.view,
				today: r.today,
				session: r.s,
				note: [
					r.s.endedMinutesAgo !== null ? `It ended ${r.s.endedMinutesAgo} minutes ago: "just finished".` : r.s.day === r.today ? "It was today." : `It was on ${r.s.day}, not today.`,
					"title is his name for it; groups: primary is what it worked, secondary a little; volume is the total lb lifted; best, when not null, a new all-time best estimated max it set. The log has no time of day.",
					...(r.next ? [nextNote(r.next, r.today)] : []),
				].join(" "),
				...(r.next ? { next: r.next } : {}),
			};
		case "usual":
			return {
				view: "today",
				today: r.today,
				usual: r.s,
				note: `Nothing saved today yet. usual is his last ${dayName(r.s)} workout (${r.s.day}): what he usually does on ${dayName(r.s)}s, not done today.`,
			};
		case "rest":
			return {
				view: "today",
				today: r.today,
				card: null,
				next: r.next,
				note: `Rest day today: ${DAY_NAMES[weekdayOf(r.today)]} is a rest day in his plan (${PLAN}) and nothing's saved today. ${nextNote(r.next, r.today)}`,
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
				thisWeek: thisWeek(r.l, r.today),
				record: r.l.record,
				note: `How the gym is going: record, when not null, is a new all-time best estimated max (lb) from the last 14 days, over his previous best. groups are what he's worked recently, as the homepage's figure lights them (1 most, 0.55 some, 0.25 a little). days are the last few calendar weeks, his plan ${PLAN}; thisWeek counts this calendar week so far; plannedDaysHit counts planned days through yesterday, and today once trained. weeksOnPlan: whole weeks in a row with every planned day hit.`,
			};
		case "progress":
			return {
				view: r.view,
				from: r.from,
				through: r.through,
				exercises: r.exercises.map((e) => ({ ...e, estimatedMax: peak(e) })),
				note: "Estimated one-rep max (Epley, sets of 12 reps or fewer), the best a week, in lb; estimatedMax is the window's peak, best the set it came from. It's an estimate, not a max he lifted.",
			};
	}
}

// QUESTIONS --------------------------------------------------------------------

type Q = { label: string; input: Partial<Input> & { view: View } };

/** The questions it answers free, each by its exact label. */
const Q_LATELY: Q = { label: "how's the gym going?", input: { view: "lately" } };
const Q_CONSISTENT: Q = { label: "how consistent have you been at the gym?", input: { view: "lately" } };
const Q_ROUTINE: Q = { label: "what are you doing at the gym today?", input: { view: "today" } };
const Q_WORKOUT: Q = { label: "what's your workout today?", input: { view: "today" } };
const Q_FOCUS: Q = { label: "what have you been training?", input: { view: "focus" } };
const Q_LEGS: Q = { label: "do you skip leg day?", input: { view: "focus", by: "region" } };
const Q_TODAY: Q = { label: "what did you do at the gym today?", input: { view: "session" } };
const Q_LIFTS: Q = { label: "how are your lifts going?", input: { view: "progress" } };
/** "what's your bench?". */
const LIFTS = ["bench", "squat", "deadlift"];
const liftQ = (lift: string): Q => ({ label: `what's your ${lift}?`, input: { view: "progress", exercise: lift } });
const QUESTIONS: Q[] = [Q_LATELY, Q_CONSISTENT, Q_ROUTINE, Q_WORKOUT, Q_FOCUS, Q_LEGS, Q_TODAY, Q_LIFTS, ...LIFTS.map(liftQ)];

/** "what's your bench?", "what is your ohp", "what's your overhead press max?". */
const LIFT_ASKED = /^what(?:'s| is) your (bench|squat|deadlift|ohp|overhead press)(?: max)?$/i;

const LiftingInput = z
	.object({
		view: z.enum(VIEWS),
		exercise: z.string().min(1).max(60).nullable().default(null).describe("progress only: one lift by name; null for his main lifts."),
		weeks: z.number().int().min(1).max(4).nullable().default(null).describe("focus only: 1 or 4; null for 4."),
		by: z.enum(["group", "region"]).nullable().default(null).describe('focus only: "region" for upper body, legs and core; null for muscle groups.'),
	})
	.strict();

/** The periods focus answers, as its weeks. */
const FOCUS_WEEKS: Record<string, number> = { last_7_days: 1, last_30_days: 4 };
/** What each metric of `stats(lifting)` is split by. */
const SPLITS: Record<string, string[]> = { workouts: ["day"], focus: ["group", "region"], e1rm: ["week"] };

export const lifting = defineCapability({
	name: "lifting",
	topic: "how his lifting is going",
	hint: "how my lifting is going",
	tree: { name: "lifting", emoji: "🏋️", brief: "Hevy workouts, muscles, bests" },
	description:
		"Tristan's lifting at the gym, from his Hevy log: today's workout, his latest, how it's going, what he trains and his lifts' estimated maxes. Never clock times.",
	input: LiftingInput,
	tool: false,
	verbs: {
		now: {
			answers: "what he's doing at the gym today, and what's next there: today's workout once saved, else the one he usually does on this weekday; once today's is done, or on a rest day (Sunday and Monday), the next planned day's usual workout too",
			example: "what are you training today?",
			in: () => ({ view: "today" as const }),
			out: (q) => (q.view === "today" ? {} : null),
		},
		find: {
			answers: 'one lift he does ("bench", "squat", "ohp", a Hevy title): its estimated one-rep max a week in lb over 26 weeks',
			example: "what's your bench?",
			in: ({ query }) => ({ view: "progress" as const, exercise: query }),
			out: (q) => (q.view === "progress" && q.exercise && (q.weeks == null || q.weeks === PROGRESS_WEEKS) ? { query: q.exercise } : null),
		},
		list: {
			answers: "newest: his latest workout, one: its title, muscles, minutes, lb lifted and any new best (today's included)",
			example: "which muscles did you hit in your last workout?",
			takes: { sort: ["newest"] },
			in: ({ limit }) => {
				if (limit && limit > 1) throw new ToolRefusal(`limit: lifting answers 1, its newest workout, not ${limit}`);
				return { view: "session" as const };
			},
			out: (q) => (q.view === "session" ? { sort: "newest", limit: 1 } : null),
		},
		stats: {
			answers: `workouts by day: how the gym is going and how consistent he's been, the last 4 calendar weeks day by day against his plan (${PLAN}), weeks on plan in a row, any new best lately; focus by group (or region: upper body, legs, core) his work sets split by muscle (no period: 4 weeks); e1rm by week his four most trained lifts' estimated one-rep max a week in lb over 26 weeks (one lift: find)`,
			example: "how's the gym going?",
			takes: { metric: ["workouts", "focus", "e1rm"], by: ["day", "week", "group", "region"], period: Object.keys(FOCUS_WEEKS) },
			in: ({ metric, by, period }) => {
				const ok = SPLITS[metric]!;
				if (!ok.includes(by)) throw new ToolRefusal(`by: ${metric} answers ${ok.map((b) => `"${b}"`).join(", ")}, not "${by}"`);
				if (period && metric !== "focus") throw new ToolRefusal(`period: ${metric} answers none, not "${period}"`);
				if (metric === "workouts") return { view: "lately" as const };
				if (metric === "e1rm") return { view: "progress" as const };
				return { view: "focus" as const, by: by === "region" ? ("region" as const) : null, weeks: period ? FOCUS_WEEKS[period]! : null };
			},
			// A call stored with weeks no period says (the retired lifting tool's) has no verb: dropped.
			out: (q) => {
				if (q.view === "lately") return { metric: "workouts", by: "day" };
				if (q.view === "progress") return q.exercise || (q.weeks != null && q.weeks !== PROGRESS_WEEKS) ? null : { metric: "e1rm", by: "week" };
				const period = Object.keys(FOCUS_WEEKS).find((p) => FOCUS_WEEKS[p] === q.weeks);
				return q.view !== "focus" || (q.weeks != null && !period) ? null : { metric: "focus", by: q.by ?? "group", ...(period ? { period } : {}) };
			},
		},
	},
	trust: "own",
	sources: [hevyMuscles, hevySession, hevyLately, hevyProgress],
	run: (input, ctx) => run(input, ctx),
	toModel: (r) => (r ? ("none" in r ? { card: null, note: r.note } : liftingModel(r)) : null),
	facts: (r) => (r ? liftingFacts(r) : []),
	toText: (r) => (r ? liftingText(r) : "I can't reach my gym log right now."),
	toWidget: (r) => (r ? liftingWidget(r) : null),
	suggestions: [{ id: "lifting.gym", label: Q_LATELY.label, input: Q_LATELY.input }],
	examples: ["what are you doing at the gym today?", "do you skip leg day?", "what's your bench?"],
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
		switch (q.view) {
			case "focus":
				return (q.by === "region" ? [Q_FOCUS, Q_LIFTS] : [Q_LEGS, Q_LIFTS, Q_LATELY]).map(ask);
			case "session":
				return [Q_LATELY, Q_ROUTINE].map(ask);
			case "today":
				return [Q_LATELY, Q_LIFTS, Q_FOCUS].map(ask);
			case "lately":
				return [Q_ROUTINE, Q_FOCUS, Q_LIFTS].map(ask);
			case "progress": {
				const one = (r && r.view === "progress" && r.one ? r.one.name : (q.exercise ?? "")).toLowerCase();
				return [...LIFTS.filter((l) => !one.includes(l)).map(liftQ), ...(q.exercise ? [Q_LIFTS] : [])].map(ask);
			}
		}
	},
});
