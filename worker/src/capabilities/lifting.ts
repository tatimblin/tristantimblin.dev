// Tristan's lifting, from his Hevy log through the Data Worker's hevy tools
// (src/sources/hevy.ts): five views, each the model's verb call.
//
//   lately    stats workouts by day: how the gym is going and how consistent, the homepage's figure and the last 4 weeks (two cards: the body, a grid beside its stats)
//   today     now: today's workout once saved, else that weekday's usual (the body)
//   session   list newest: one workout, the muscle figure lit, its title, time and any new best (the body)
//   focus     stats focus by group or region: what he trains (rows)
//   progress  find: an exercise's estimated max (the body over its line); stats e1rm by week: his main lifts' (a chart)
//
// Each a card@1; the body is a special part, the figure with its side column.
//
// The words are one short takeaway that leaves the figures to the card;
// captions are dates only. Never clock times or ids.

import { card } from "@whois/chat-protocol/cards";
import { lineEnds, type BodyData } from "@whois/chat-protocol/cards/body";
import type { DayState } from "@whois/chat-protocol/cards/calendar";
import type { BodyPart } from "@whois/chat-protocol/parts/body";
import type { Frame } from "@whois/chat-protocol/parts/frame";
import { count, listOf, shortDate } from "@whois/chat-protocol/format";
import { isPlanned, PLAN, weekdayOf } from "@whois/domain/hevy";
import { groupName } from "@whois/domain/hevy-figure";
import { daysBetween, mondayOf } from "@whois/domain/time";
import { askedBy, defineCapability, none, VERB_INPUT, type None, type ToolContext, type VerbCall } from "../core/capability";
import { hevyLately, hevyMuscles, hevyProgress, hevySession, type HevyLately, type HevyProgress, type HevySession } from "../sources/hevy";

type View = "lately" | "today" | "session" | "focus" | "progress";

/** Progress's window: 26 weeks, "last 6 months". */
const PROGRESS_WEEKS = 26;
const WINDOW = "last 6 months";

// WORDS ------------------------------------------------------------------------

/** 3.875 → "3.9", 4 → "4". */
const oneDecimal = (n: number) => String(Math.round(n * 10) / 10);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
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

export type LiftingResult =
	| { view: "focus"; by: "group" | "region"; days: number; from: string; through: string; rows: { name: string; sets: number; percent: number }[]; lightest: { name: string; sets: number; percent: number } | null }
	| { view: "session"; today: string; s: Session }
	/** today, nothing saved yet: the newest workout on today's weekday, his usual. */
	| { view: "usual"; today: string; s: Session }
	| { view: "lately"; today: string; l: HevyLately & { through: string } }
	| { view: "progress"; from: string; through: string; weeks: number; one: Exercise | null; exercises: Exercise[] };

/** What a call asks: its view, one lift (find), focus's split and weeks. */
type Ask = { view: View; exercise: string | null; weeks: number; by: "group" | "region" };

/** The periods focus answers, as its weeks; none is 4. */
const FOCUS_WEEKS: Record<string, number> = { last_7_days: 1, last_30_days: 4 };

function askOf(q: VerbCall): Ask {
	const ask = (view: View, exercise: string | null = null): Ask => ({ view, exercise, weeks: PROGRESS_WEEKS, by: "group" });
	if (q.verb === "now") return ask("today");
	if (q.verb === "find") return ask("progress", q.query);
	if (q.verb === "list") return ask("session");
	if (q.metric === "workouts") return ask("lately");
	if (q.metric === "e1rm") return ask("progress");
	return { view: "focus", exercise: null, weeks: q.period ? FOCUS_WEEKS[q.period]! : 4, by: q.by === "region" ? "region" : "group" };
}

const EMPTY = (note = "") => none("My gym log is empty right now.", `No card: the Data Worker has no gym log stored.${note}`);

type Run = (input: Ask, ctx: ToolContext) => Promise<LiftingResult | None>;

const run: Run = async (q, ctx) => {
	const { by, weeks } = q;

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
		const day = DAY_NAMES[weekdayOf(ctx.today)]!;
		const { session } = await ctx.load(hevySession, { weekday: weekdayOf(ctx.today) });
		if (session?.day === ctx.today) return { view: "session", today: ctx.today, s: session };
		if (!isPlanned(ctx.today)) return none("Rest day today.", `No card: ${day} is a rest day in his plan (${PLAN}) and nothing's saved today.`, [day]);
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

export function liftingText(r: LiftingResult): string {
	switch (r.view) {
		case "focus":
			if (r.by === "region") return `Legs get ${r.rows.find((x) => x.name === "legs")!.percent}% of my sets.`;
			return `Mostly ${listOf(r.rows.slice(0, 3).map((x) => x.name))}.`;
		case "session": {
			const what = sessionWords(r.s);
			const news = bestWords(r.s) ? `, and ${bestWords(r.s)}` : "";
			if (r.s.endedMinutesAgo !== null) return r.s.volume ? `Just finished ${what}: ${count(r.s.volume)} lb${news}.` : `Just finished ${what}${news}.`;
			const when = dayWord(r.s.day, r.today);
			if (when === "today") return `Today was ${what}${news}.`;
			// Not a planned day: a rest day. Else he may yet go.
			const lead = isPlanned(r.today) ? "Nothing yet today. " : "Rest day today. ";
			return `${lead}${cap(when)} was ${what}${news}.`;
		}
		case "usual":
			return `${dayName(r.s)}s are usually ${r.s.title ?? sessionWords(r.s)}.`;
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

/** A card of the body: the muscle figure and its side column, then any part under it. */
const bodyCard = (title: string, b: Omit<BodyPart, "type" | "source">, caption: string, ...under: Frame["parts"]) =>
	card.make({ name: "hevy", title, parts: [{ type: "body", source: "lifting", ...b }, ...under], caption });

export function liftingWidget(r: LiftingResult) {
	switch (r.view) {
		case "focus":
			return card.make({
				name: "hevy",
				title: r.by === "region" ? `gym · by region, last ${r.days} days` : `gym · last ${r.days} days`,
				parts: [
					{
						type: "rows",
						source: "lifting",
						rows: [
							...r.rows.map((x) => ({ title: x.name, value: `${x.percent}%`, detail: `${oneDecimal(x.sets)} sets` })),
							...(r.lightest ? [{ title: `lightest: ${r.lightest.name}`, value: `${r.lightest.percent}%`, detail: `${oneDecimal(r.lightest.sets)} sets` }] : []),
						],
					},
				],
				caption: span(r.from, r.through),
			});
		case "session": {
			const { s } = r;
			const fig = workoutFigure(s, "worked");
			return bodyCard(
				// "gym · today · leg day", "gym · saturday", "gym · dec 3".
				`gym · ${dayWord(s.day, r.today).toLowerCase()}${titled(s)}`,
				{
					groups: fig.groups,
					legend: [...fig.legend, ...(s.best ? [{ label: "new best", value: `${liftName(s.best.name).label} ${s.best.max} lb`, hot: true }] : [])],
					...(s.volume ? { headline: { display: count(s.volume), unit: "lb lifted" } } : {}),
					stats: [{ label: "work sets", display: String(s.workSets) }, ...(s.minutes ? [{ label: "time", display: `${s.minutes} min` }] : [])],
					...(s.endedMinutesAgo !== null ? { live: { endedMinutesAgo: Math.min(59, s.endedMinutesAgo) } } : {}),
				},
				shortDate(s.day),
			);
		}
		case "usual": {
			// His usual for the weekday, not done: "usually" over its muscles, its date under.
			const fig = workoutFigure(r.s, "usually");
			return bodyCard(`gym · ${dayName(r.s).toLowerCase()}s${titled(r.s)}`, fig, shortDate(r.s.day));
		}
		case "lately": {
			const { l } = r;
			const rows = latelyRows(l, r.today);
			const dates = span(l.days[0]?.day ?? l.through, l.through);
			return [
				// The figure says what's been worked; beside it only news: a new best.
				bodyCard(
					"gym · worked lately",
					{
						groups: l.groups,
						...(l.record
							? {
									headline: { display: String(l.record.max), unit: "lb" },
									legend: [{ label: "new best", value: `${liftName(l.record.name).label} · ${shortDate(l.record.day)}`, hot: true }],
								}
							: {}),
					},
					shortDate(l.through),
				),
				...(rows.length
					? [
							card.make({
								name: "hevy",
								title: `gym · last ${rows.length} weeks`,
								parts: [
									{
										type: "grid",
										source: "lifting",
										rows,
										legend: [
											{ state: "on", label: "trained" },
											{ state: "miss", label: "missed" },
										],
									},
									{
										type: "figure",
										source: "lifting",
										stats: [
											{ label: "planned days", value: `${l.plannedDaysHit}/${l.plannedDays}` },
											{ label: "weeks on plan", value: String(l.weeksOnPlan) },
										],
									},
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
				const title = `gym · ${liftName(e.name).label}`;
				const points = e.weeks.map((w) => ({ x: w.from, y: w.max }));
				// The max by week, wide under the figure, its ends labelled.
				return bodyCard(
					title,
					{
						groups: [{ group: e.primary, level: 1 as const }, ...e.secondary.filter((g) => g !== e.primary).map((group) => ({ group, level: 0.55 as const }))].filter((g) =>
							/^[a-z][a-z_]*$/.test(g.group),
						),
						headline: { display: String(peak(e)), unit: "lb" },
						stats: [{ label: "best set", display: `${e.best.weight} × ${e.best.reps}` }, ...(e.weeks.length > 1 ? [{ label: `since ${shortDate(e.weeks[0]!.from)}`, display: gainWords(e.gain) }] : [])],
					},
					span(first.from, r.through),
					{ type: "chart", source: "lifting", series: [{ label: title, points }], ends: lineEnds({ points, from: String(first.max), to: String(last.max) }) },
				);
			}
			return card.make({
				name: "hevy",
				title: `gym · lifts, ${WINDOW}`,
				parts: [
					{
						type: "chart",
						source: "lifting",
						series: r.exercises.map((e) => {
							const n = liftName(e.name);
							return {
								label: n.label,
								...(n.sub ? { sub: n.sub } : {}),
								points: e.weeks.map((w) => ({ x: w.from, y: w.max })),
								...(e.weeks.length > 1 ? { gain: { display: gainWords(e.gain), from: String(e.weeks[0]!.max), to: String(e.weeks.at(-1)!.max) } } : {}),
							};
						}),
					},
				],
				caption: span(r.from, r.through),
			});
		}
	}
}

// FACTS AND MODEL --------------------------------------------------------------

function liftingFacts(r: LiftingResult): (string | number)[] {
	switch (r.view) {
		case "focus":
			return [r.days, `${r.days} days`, r.from, r.through, ...[...r.rows, ...(r.lightest ? [r.lightest] : [])].flatMap((x) => [x.name, x.percent, `${x.percent}%`, oneDecimal(x.sets)])];
		case "session":
		case "usual":
			return [
				r.s.day,
				...(r.s.title ? [r.s.title] : []),
				...(r.view === "usual" ? [dayName(r.s), `${dayName(r.s)}s`] : []),
				r.s.minutes,
				`${r.s.minutes} min`,
				r.s.exercises,
				r.s.workSets,
				r.s.volume,
				count(r.s.volume),
				...(r.s.endedMinutesAgo !== null ? [r.s.endedMinutesAgo] : []),
				...r.s.groups.flatMap((g) => [groupName(g.group), g.sets]),
				...r.s.lifts.flatMap((l) => [l.name, l.sets]),
				...(r.s.best ? [r.s.best.name, liftName(r.s.best.name).label, r.s.best.max, r.s.best.previous, `${r.s.best.max} lb`, r.s.best.max - r.s.best.previous] : []),
			];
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
				].join(" "),
			};
		case "usual":
			return {
				view: "today",
				today: r.today,
				usual: r.s,
				note: `Nothing saved today yet. usual is his last ${dayName(r.s)} workout (${r.s.day}): what he usually does on ${dayName(r.s)}s, not done today.`,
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

type Q = { label: string; input: VerbCall };

/** The questions it answers free, each by its exact label. */
const Q_LATELY: Q = { label: "how's the gym going?", input: { verb: "stats", metric: "workouts", by: "day" } };
const Q_CONSISTENT: Q = { label: "how consistent have you been at the gym?", input: Q_LATELY.input };
const Q_ROUTINE: Q = { label: "what are you doing at the gym today?", input: { verb: "now" } };
const Q_WORKOUT: Q = { label: "what's your workout today?", input: { verb: "now" } };
const Q_FOCUS: Q = { label: "what have you been training?", input: { verb: "stats", metric: "focus", by: "group" } };
const Q_LEGS: Q = { label: "do you skip leg day?", input: { verb: "stats", metric: "focus", by: "region" } };
const Q_TODAY: Q = { label: "what did you do at the gym today?", input: { verb: "list", sort: "newest" } };
const Q_LIFTS: Q = { label: "how are your lifts going?", input: { verb: "stats", metric: "e1rm", by: "week" } };
/** "what's your bench?". */
const LIFTS = ["bench", "squat", "deadlift"];
const liftQ = (lift: string): Q => ({ label: `what's your ${lift}?`, input: { verb: "find", query: lift } });
const QUESTIONS: Q[] = [Q_LATELY, Q_CONSISTENT, Q_ROUTINE, Q_WORKOUT, Q_FOCUS, Q_LEGS, Q_TODAY, Q_LIFTS, ...LIFTS.map(liftQ)];

/** "what's your bench?", "what is your ohp", "what's your overhead press max?". */
const LIFT_ASKED = /^what(?:'s| is) your (bench|squat|deadlift|ohp|overhead press)(?: max)?$/i;

/** The longest lift name it looks up. */
const MAX_LIFT = 60;
/** What each metric of `stats(lifting)` is split by. */
const SPLITS: Record<string, string[]> = { workouts: ["day"], focus: ["group", "region"], e1rm: ["week"] };

export const lifting = defineCapability({
	name: "lifting",
	topic: "how his lifting is going",
	tree: { name: "lifting", emoji: "🏋️", brief: "Hevy workouts, muscles, bests" },
	description:
		"Tristan's lifting at the gym, from his Hevy log: today's workout, his latest, how it's going, what he trains and his lifts' estimated maxes. Never clock times.",
	input: VERB_INPUT,
	tool: false,
	verbs: {
		now: {
			answers: "what he's doing at the gym today: today's workout once saved, else the one he usually does on this weekday; Sunday and Monday are rest",
			example: "what are you training today?",
		},
		find: {
			answers: 'one lift he does ("bench", "squat", "ohp", a Hevy title): its estimated one-rep max a week in lb over 26 weeks',
			example: "what's your bench?",
			check: ({ query }) => (query.length > MAX_LIFT ? `query: Too big: expected string to have <=${MAX_LIFT} characters` : undefined),
		},
		list: {
			answers: "newest: his latest workout, one: its title, muscles, minutes, lb lifted and any new best (today's included)",
			example: "which muscles did you hit in your last workout?",
			takes: { sort: ["newest"] },
			usual: { limit: 1 },
			check: ({ limit }) => (limit && limit > 1 ? `limit: lifting answers 1, its newest workout, not ${limit}` : undefined),
		},
		stats: {
			answers: `workouts by day: how the gym is going and how consistent he's been, the last 4 calendar weeks day by day against his plan (${PLAN}), weeks on plan in a row, any new best lately; focus by group (or region: upper body, legs, core) his work sets split by muscle (no period: 4 weeks); e1rm by week his four most trained lifts' estimated one-rep max a week in lb over 26 weeks (one lift: find)`,
			example: "how's the gym going?",
			takes: { metric: ["workouts", "focus", "e1rm"], by: ["day", "week", "group", "region"], period: Object.keys(FOCUS_WEEKS) },
			check: ({ metric, by, period }) => {
				const ok = SPLITS[metric]!;
				if (!ok.includes(by)) return `by: ${metric} answers ${ok.map((b) => `"${b}"`).join(", ")}, not "${by}"`;
				if (period && metric !== "focus") return `period: ${metric} answers none, not "${period}"`;
				return undefined;
			},
		},
	},
	trust: "own",
	sources: [hevyMuscles, hevySession, hevyLately, hevyProgress],
	run: (input, ctx) => run(askOf(input), ctx),
	toModel: (r) => (r ? ("none" in r ? { card: null, note: r.note } : liftingModel(r)) : null),
	facts: (r) => (r ? liftingFacts(r) : []),
	toText: (r) => (r ? liftingText(r) : "I can't reach my gym log right now."),
	toWidget: (r) => (r ? liftingWidget(r) : null),
	offers: (r) => ({ key: r.view === "lately" ? ["lately", "weeks"] : r.view === "progress" && r.one ? "lift" : r.view }),
	suggestions: [{ id: "lifting.gym", label: Q_LATELY.label, input: Q_LATELY.input }],
	examples: ["what are you doing at the gym today?", "do you skip leg day?", "what's your bench?"],
	templates: [
		{ id: "lifting.ask", parse: askedBy(QUESTIONS.map((q) => ({ label: q.label, input: q.input }))) },
		{
			id: "lifting.lift",
			parse: (q) => {
				const m = LIFT_ASKED.exec(q);
				return m ? { verb: "find" as const, query: m[1]!.toLowerCase() } : null;
			},
		},
	],
	// Stay on lifting: the views not just asked, an exercise's neighbours.
	followups: (input, r) => {
		const q = askOf(input);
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
