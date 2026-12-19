// Tristan's Volo softball, through the Data Worker's volo tools
// (src/sources/volo.ts), softball only, as the homepage's tile shows it:
// its input, `{ view, span, limit }`, has five views, which the model asks
// as `now(softball)` (next), `list(softball)` (recent) and `stats(softball)`
// (record and runs by total, season by game).
//
//   record   his win–loss record: the whole career, or the latest season (tally@1)
//   season   how a season went, game by game, W and L marked: the latest, or every season a row (calendar@1)
//   next     the next game's day, kick-off and opponent (list@1)
//   recent   the latest games' results (list@1)
//   runs     the running run differential: game by game in the latest season, or season by season (series@1)
//
// A season's finish is where it ENDED, after the playoffs (the Data
// Worker's `finish`, the tile's rule): topping the table and losing the
// Final is 2nd. Never a venue, league name or link.

import { z } from "zod";
import { calendar, list, series, tally } from "@whois/chat-protocol/cards";
import type { CalendarCell, CalendarData } from "@whois/chat-protocol/cards/calendar";
import { MAX_CELLS } from "@whois/chat-protocol/cards/calendar";
import type { ListData } from "@whois/chat-protocol/cards/list";
import type { SeriesData } from "@whois/chat-protocol/cards/series";
import type { TallyData } from "@whois/chat-protocol/cards/tally";
import { count, monthYear, shortDate } from "@whois/chat-protocol/format";
import type { VoloScheduled, VoloSeason, VoloSeasons } from "@whois/domain/volo";
import { ordinal, roundShort } from "@whois/domain/volo-rules";
import { askedBy, defineCapability, none, ToolRefusal, type None, type ToolContext } from "../core/capability";
import { voloNext, voloRecent, voloSeasons } from "../sources/volo";

export const VIEWS = ["record", "season", "next", "recent", "runs"] as const;
type View = (typeof VIEWS)[number];
export const SPANS = ["latest", "career"] as const;
type Span = (typeof SPANS)[number];

/** Softball only: the tile's sport. */
const SPORT = { sport: "softball" } as const;

// WORDS ------------------------------------------------------------------------

/** "5–2", or "5–2–1" with a tie. En dashes: a span between figures. */
const tallyOf = (w: number, l: number, t: number) => [w, l, ...(t ? [t] : [])].join("–");
/** "+23", "0", "−4". */
const signed = (n: number) => (n > 0 ? `+${count(n)}` : n < 0 ? `−${count(-n)}` : "0");
/** "2nd of 8", "2nd of 8 so far". */
const finishWords = (s: VoloSeason) => (s.finish ? `${ordinal(s.finish.place)} of ${s.finish.of}${s.finish.final ? "" : " so far"}` : null);
/** "Dec 15 – Dec 22", or one day. */
const span = (from: string, to: string) => (from === to ? shortDate(from) : `${shortDate(from)} – ${shortDate(to)}`);
/** Seasons over years: "Oct 2023 – Dec 2026". */
const years = (from: string, to: string) => `${monthYear(from)} – ${monthYear(to)}`;
/** "vs Alphas · Final". */
const gameDetail = (g: { opponent: string; playoff: boolean; round?: string }) => `vs ${g.opponent}${g.playoff ? ` · ${g.round ?? "playoffs"}` : ""}`;
const RESULT_WORD = { W: "win", L: "loss", T: "tie" } as const;
/** "2026-12-22" → "Tuesday". */
const weekday = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });

/** Wins, losses and ties over games. */
function recordOf(games: VoloScheduled[]) {
	return { wins: games.filter((g) => g.result === "W").length, losses: games.filter((g) => g.result === "L").length, ties: games.filter((g) => g.result === "T").length };
}

// CARDS ------------------------------------------------------------------------

type Card = { kind: "tally"; data: TallyData } | { kind: "calendar"; data: CalendarData } | { kind: "list"; data: ListData } | { kind: "series"; data: SeriesData };

/** What a call answers: the card, the template sentence, what the model reads, and the facts. */
type SoftballResult = { view: View; card: Card; text: string; model: unknown; facts: (string | number)[] };
type Result = SoftballResult | (None & { view: View });

/** A game's cell: W on, L missed, T off, all marked; no result yet: today, to come, or a gap. */
function cell(g: VoloScheduled, today: string): CalendarCell {
	if (g.result === "W") return { state: "on", mark: "W" };
	if (g.result === "L") return { state: "miss", mark: "L" };
	if (g.result === "T") return { state: "off", mark: "T" };
	return { state: g.date === today ? "today" : g.date > today ? "future" : "off" };
}

/** A season's columns as the tile's linescore heads them: the weeks, then
 *  the bracket's rounds, and while it runs with no playoff game yet, a
 *  column held for each of the last two rounds. */
function seasonColumns(s: VoloSeason): { label: string; game: VoloScheduled | null }[] {
	let week = 0;
	const cols = s.schedule.map((g) => ({ label: g.playoff ? roundShort(g.round ?? null) : String(++week), game: g as VoloScheduled | null }));
	const over = s.schedule.every((g) => g.result);
	if (!over && !s.schedule.some((g) => g.playoff)) cols.push({ label: "SF", game: null }, { label: "F", game: null });
	return cols.slice(0, MAX_CELLS);
}

const titles = (all: VoloSeason[]) => all.filter((s) => s.champion).length;
const finals = (all: VoloSeason[]) => all.filter((s) => s.schedule.some((g) => g.round === "Finals")).length;

// VIEWS ------------------------------------------------------------------------

function record(d: VoloSeasons, played: VoloSeason[], which: Span): SoftballResult {
	const latest = played[0]!;
	if (which === "latest") {
		const r = latest.record ?? { wins: 0, losses: 0, ties: 0 };
		const display = tallyOf(r.wins, r.losses, r.ties);
		const finish = finishWords(latest);
		const playoffs = recordOf(latest.schedule.filter((g) => g.playoff));
		const over = latest.schedule.every((g) => g.result);
		const first = latest.schedule[0]!.date;
		const last = latest.schedule.at(-1)!.date;
		const items = [
			...(finish ? [{ label: "finish", value: finish }] : []),
			...(playoffs.wins + playoffs.losses + playoffs.ties ? [{ label: "playoffs", value: tallyOf(playoffs.wins, playoffs.losses, playoffs.ties) }] : []),
			...(latest.runs ? [{ label: "run differential", value: signed(latest.runs.diff) }] : []),
		];
		return {
			view: "record",
			card: {
				kind: "tally",
				data: {
					name: "volo",
					title: `softball · ${latest.name}`,
					metric: "record",
					value: r.wins,
					display,
					unit: { one: "record", other: "record" },
					window: { label: latest.name, from: first, to: last, through: d.through && d.through < last ? d.through : last, rolling: false, partial: !over },
					exact: true,
					items,
				},
			},
			text: over ? `We went ${display} in ${latest.name}${finish ? ` and finished ${finish}` : ""}.` : `We're ${display} in ${latest.name}${finish ? `, ${finish}` : ""}.`,
			model: { season: latest.name, record: display, finish, champion: latest.champion, playoffs: tallyOf(playoffs.wins, playoffs.losses, playoffs.ties), runs: latest.runs, over, note: "The record is the league table's, regular season; playoffs are separate. finish is where the season ended, after the playoffs." },
			facts: [latest.name, display, ...(finish ? [finish] : []), ...items.map((i) => i.value), first, last, shortDate(first), shortDate(last)],
		};
	}
	const o = d.overall;
	const display = tallyOf(o.wins, o.losses, o.ties);
	const first = played.at(-1)!.schedule[0]!.date;
	const last = latest.schedule.at(-1)!.date;
	const items = [
		{ label: played.length === 1 ? "season" : "seasons", value: count(played.length) },
		{ label: titles(played) === 1 ? "title" : "titles", value: count(titles(played)) },
		{ label: finals(played) === 1 ? "final" : "finals", value: count(finals(played)) },
		{ label: "run differential", value: signed(o.runs.diff) },
	];
	const t = titles(played);
	return {
		view: "record",
		card: {
			kind: "tally",
			data: {
				name: "volo",
				title: "softball · every season",
				metric: "record",
				value: o.wins,
				display,
				unit: { one: "record", other: "record" },
				window: { label: "every season", from: first, to: last, through: d.through && d.through < last ? d.through : last, rolling: false, partial: !latest.schedule.every((g) => g.result) },
				exact: true,
				items,
			},
		},
		text: `I'm ${display} in softball over ${count(played.length)} seasons${t ? `, with ${t === 1 ? "a title" : `${t} titles`}` : ""}.`,
		model: { record: display, seasons: played.length, titles: t, finals: finals(played), runs: o.runs, note: "Every game with a result, playoffs included." },
		facts: [display, ...items.map((i) => i.value), played.length, t, first, last, shortDate(first), shortDate(last)],
	};
}

function season(d: VoloSeasons, played: VoloSeason[], which: Span, ctx: ToolContext): SoftballResult {
	if (which === "latest") {
		const s = played[0]!;
		const cols = seasonColumns(s);
		const finish = finishWords(s);
		const r = s.record ?? { wins: 0, losses: 0, ties: 0 };
		const display = tallyOf(r.wins, r.losses, r.ties);
		const over = s.schedule.every((g) => g.result);
		const first = s.schedule[0]!.date;
		const last = s.schedule.at(-1)!.date;
		const stats = [
			{ label: "record", display },
			...(finish ? [{ label: "finish", display: finish }] : []),
			...(s.runs ? [{ label: "runs", display: signed(s.runs.diff) }] : []),
		];
		return {
			view: "season",
			card: {
				kind: "calendar",
				data: {
					name: "volo",
					title: `softball · ${s.name}`,
					columns: cols.map((c) => c.label),
					rows: [{ label: s.name, cells: cols.map((c) => (c.game ? cell(c.game, ctx.today) : { state: "future" })) }],
					legend: [
						{ state: "on", label: "won" },
						{ state: "miss", label: "lost" },
					],
					stats,
					caption: span(first, last),
				},
			},
			text: over
				? `${s.name} went ${display}${finish ? ` and we finished ${finish}` : ""}${s.champion ? ", champions" : ""}.`
				: `${s.name} is ${display} so far${s.finish ? `, ${ordinal(s.finish.place)} of ${s.finish.of} in the table` : ""}.`,
			model: {
				season: s.name,
				record: display,
				finish,
				...(s.tableRank ? { tableRank: ordinal(s.tableRank) } : {}),
				champion: s.champion,
				runs: s.runs,
				games: s.schedule.map((g) => ({ date: g.date, opponent: g.opponent, ...(g.round ? { round: g.round } : {}), result: g.result, score: g.score })),
				note: "record: the league table's regular season. finish: where the season ended after the playoffs (tableRank: the regular-season table, when different).",
			},
			facts: [s.name, display, ...(finish ? [finish] : []), ...(s.runs ? [signed(s.runs.diff), s.runs.for, s.runs.against] : []), ...(s.tableRank ? [ordinal(s.tableRank)] : []), first, last, shortDate(first), shortDate(last), ...s.schedule.flatMap((g) => [g.opponent, ...(g.score ? [g.score] : [])])],
		};
	}
	// Every season a row, oldest first, a column a game.
	const oldest = [...played].reverse();
	const width = Math.min(MAX_CELLS, Math.max(...oldest.map((s) => s.schedule.length)));
	const o = d.overall;
	const display = tallyOf(o.wins, o.losses, o.ties);
	const first = oldest[0]!.schedule[0]!.date;
	const last = played[0]!.schedule.at(-1)!.date;
	return {
		view: "season",
		card: {
			kind: "calendar",
			data: {
				name: "volo",
				title: "softball · every season",
				columns: Array.from({ length: width }, (_, i) => String(i + 1)),
				rows: oldest.slice(-53).map((s) => ({
					label: s.name,
					cells: Array.from({ length: width }, (_, i): CalendarCell => (s.schedule[i] ? cell(s.schedule[i]!, ctx.today) : { state: "off" })),
				})),
				legend: [
					{ state: "on", label: "won" },
					{ state: "miss", label: "lost" },
				],
				stats: [
					{ label: "record", display },
					{ label: titles(played) === 1 ? "title" : "titles", display: count(titles(played)) },
					{ label: finals(played) === 1 ? "final" : "finals", display: count(finals(played)) },
				],
				caption: years(first, last),
			},
		},
		text: `I'm ${display} over ${count(played.length)} softball seasons, with ${count(titles(played))} ${titles(played) === 1 ? "title" : "titles"} in ${count(finals(played))} ${finals(played) === 1 ? "Final" : "Finals"}.`,
		model: {
			record: display,
			titles: titles(played),
			finals: finals(played),
			seasons: played.map((s) => ({ season: s.name, record: s.record ? tallyOf(s.record.wins, s.record.losses, s.record.ties) : null, finish: finishWords(s), ...(s.tableRank ? { tableRank: ordinal(s.tableRank) } : {}), champion: s.champion, runs: s.runs?.diff ?? null })),
			note: "Newest first. finish: where each season ended after the playoffs.",
		},
		facts: [display, titles(played), finals(played), played.length, first, last, monthYear(first), monthYear(last), ...played.flatMap((s) => [s.name, ...(finishWords(s) ? [finishWords(s)!] : []), ...(s.record ? [tallyOf(s.record.wins, s.record.losses, s.record.ties)] : []), ...(s.runs ? [signed(s.runs.diff)] : [])])],
	};
}

function runs(d: VoloSeasons, played: VoloSeason[], which: Span): SoftballResult | None {
	if (which === "latest") {
		const s = played[0]!;
		const decided = s.schedule.filter((g) => g.result);
		if (!decided.length) return none(`${s.name} hasn't had a game with a score yet.`, "No game of the latest season has a result yet.", [s.name]);
		// The season's own running differential, a point a day (a doubleheader's last).
		let run = 0;
		const byDay = new Map<string, number>();
		for (const g of decided) byDay.set(g.date, (run += (g.for ?? 0) - (g.against ?? 0)));
		const points = [...byDay].map(([x, y]) => ({ x, y }));
		const r = s.runs!;
		const first = decided[0]!.date;
		const last = decided.at(-1)!.date;
		return {
			view: "runs",
			card: {
				kind: "series",
				data: {
					name: "volo",
					title: `softball · ${s.name} runs`,
					headline: { display: signed(r.diff), unit: "runs" },
					stats: [
						{ label: "scored", display: count(r.for) },
						{ label: "allowed", display: count(r.against) },
					],
					series: [{ label: "runs", sub: `${decided.length} games`, points }],
					mode: "line",
					caption: span(first, last),
				},
			},
			text: `We're ${signed(r.diff)} in runs in ${s.name}, ${count(r.for)} scored and ${count(r.against)} allowed.`,
			model: { season: s.name, runs: r, games: decided.map((g) => ({ date: g.date, score: g.score, result: g.result })) },
			facts: [s.name, signed(r.diff), r.diff, r.for, r.against, decided.length, first, last, shortDate(first), shortDate(last), ...decided.flatMap((g) => (g.score ? [g.score] : []))],
		};
	}
	// Season by season: the running differential at each season's last scored game.
	const oldest = [...played].reverse().filter((s) => s.schedule.some((g) => g.running !== null));
	const points = oldest.slice(-60).map((s) => {
		const g = s.schedule.filter((x) => x.running !== null).at(-1)!;
		return { x: g.date, y: g.running! };
	});
	const o = d.overall.runs;
	const first = oldest[0]!.schedule[0]!.date;
	const last = points.at(-1)!.x;
	return {
		view: "runs",
		card: {
			kind: "series",
			data: {
				name: "volo",
				title: "softball · run differential",
				headline: { display: signed(o.diff), unit: "runs" },
				stats: [
					{ label: "scored", display: count(o.for) },
					{ label: "allowed", display: count(o.against) },
				],
				series: [{ label: "runs", sub: `${oldest.length} seasons`, points }],
				mode: "line",
				caption: years(first, last),
			},
		},
		text: `I'm ${signed(o.diff)} in runs over ${count(oldest.length)} softball seasons, ${count(o.for)} scored and ${count(o.against)} allowed.`,
		model: { runs: o, seasons: oldest.map((s) => ({ season: s.name, runs: s.runs, runningAfter: points.find((p) => s.schedule.some((g) => g.date === p.x))?.y ?? null })).reverse() },
		facts: [signed(o.diff), o.diff, o.for, o.against, oldest.length, first, last, monthYear(first), monthYear(last), ...oldest.flatMap((s) => [s.name, ...(s.runs ? [signed(s.runs.diff)] : [])]), ...points.map((p) => p.y)],
	};
}

async function read(view: View, which: Span, limit: number, ctx: ToolContext): Promise<Result> {
	if (view === "next") {
		const { game: g } = await ctx.load(voloNext, SPORT);
		if (!g) return { view, ...none("I don't have a softball game on the schedule right now.", "No softball fixture ahead. list(softball) has the latest results.") };
		const detail = `${gameDetail(g)}${g.week ? ` · week ${g.week}` : ""}`;
		const day = weekday(g.date);
		const when = shortDate(g.date);
		return {
			view,
			card: { kind: "list", data: { name: "volo", title: "softball · next game", items: [{ label: `${day.slice(0, 3)} ${when}`, value: g.time, detail }] } },
			text: `My next softball game is ${day}, ${when} at ${g.time} against ${g.opponent}.`,
			model: { date: g.date, day, time: g.time, opponent: g.opponent, ...(g.round ? { round: g.round } : {}), ...(g.week ? { week: g.week } : {}), season: g.season },
			facts: [g.date, day, when, g.time, g.opponent, ...(g.week ? [g.week] : []), ...(g.season ? [g.season] : []), ...(g.round ? [g.round] : [])],
		};
	}
	if (view === "recent") {
		const { games } = await ctx.load(voloRecent, { limit, ...SPORT });
		const scored = games.filter((g) => g.result);
		if (!games.length) return { view, ...none("I haven't played any softball yet.", "No softball games played.") };
		const lead = scored[0];
		return {
			view,
			card: {
				kind: "list",
				data: {
					name: "volo",
					title: games.length === 1 ? "softball · last game" : "softball · recent games",
					items: games.map((g) => ({
						label: shortDate(g.date),
						value: g.result && g.score ? `${g.result} ${g.score}` : "no score",
						detail: gameDetail(g),
					})),
				},
			},
			text: lead
				? `My last scored game was a ${lead.score} ${RESULT_WORD[lead.result!]} against ${lead.opponent} on ${shortDate(lead.date)}.`
				: `My last game, on ${shortDate(games[0]!.date)}, has no score yet.`,
			model: { games: games.map((g) => ({ date: g.date, opponent: g.opponent, ...(g.round ? { round: g.round } : {}), result: g.result, score: g.score })) },
			facts: games.flatMap((g) => [g.date, shortDate(g.date), g.opponent, ...(g.score ? [g.score] : []), ...(g.round ? [g.round] : []), ...(g.season ? [g.season] : [])]),
		};
	}
	const d = await ctx.load(voloSeasons, SPORT);
	const played = d.seasons.filter((s) => s.schedule.length);
	if (!played.length) return { view, ...none("I haven't played any softball yet.", "No softball seasons.") };
	if (view === "record") return record(d, played, which);
	if (view === "season") return season(d, played, which, ctx);
	const r = runs(d, played, which);
	return "none" in r ? { view, ...r } : r;
}

/** The questions that run it free, offered after each other. */
const QUESTIONS: { label: string; input: { view: View; span?: Span; limit?: number } }[] = [
	{ label: "how did your last softball season go?", input: { view: "season", span: "latest" } },
	{ label: "what's your softball record?", input: { view: "record", span: "career" } },
	{ label: "when's your next softball game?", input: { view: "next" } },
	{ label: "what's your softball run differential?", input: { view: "runs", span: "career" } },
	{ label: "how have your softball seasons gone?", input: { view: "season", span: "career" } },
	{ label: "how did your last softball games go?", input: { view: "recent", limit: 5 } },
];

const SoftballInput = z
	.object({
		view: z.enum(VIEWS).default("record"),
		span: z.enum(SPANS).default("career"),
		limit: z.number().int().min(1).max(10).default(5),
	})
	.strict();

export const softball = defineCapability({
	name: "softball",
	topic: "his softball team",
	hint: "how my softball team is doing",
	tree: { name: "softball", emoji: "🥎", brief: "Volo seasons, games, record" },
	description: "Tristan's rec softball (Volo): the win–loss record, how a season went game by game and where it finished after the playoffs, the next game, the latest results, and the run differential.",
	input: SoftballInput,
	tool: false,
	verbs: {
		now: { answers: "his next Volo softball game: the day, the time and who he plays", example: "when's your next softball game?", in: () => ({ view: "next" as const }), out: (q) => (q.view === "next" ? {} : null) },
		list: {
			answers: "his latest Volo softball results (1 for the last game, else 5)",
			example: "how did your last softball games go?",
			takes: { sort: ["newest"] },
			in: ({ limit }) => ({ view: "recent" as const, limit: Math.min(limit ?? 5, 10) }),
			out: (q) => (q.view === "recent" ? { sort: "newest", limit: q.limit } : null),
		},
		stats: {
			answers:
				'his Volo softball: record the win–loss record ("total"), or by game how a season went, W/L marked, and where it finished after the playoffs; runs "total" the running run differential, game by game. this_season is the latest season; all_time every season, each by name (use it for a past season, "last spring")',
			example: "what's your softball record?",
			takes: { metric: ["record", "runs"], by: ["total", "game"], period: ["this_season", "all_time"] },
			in: ({ metric, by, period }) => {
				if (metric === "runs" && by !== "total") throw new ToolRefusal(`by: runs answers "total", not "${by}"`);
				return { view: metric === "runs" ? ("runs" as const) : by === "game" ? ("season" as const) : ("record" as const), span: period === "this_season" ? ("latest" as const) : ("career" as const) };
			},
			out: (q) => {
				const period = q.span === "latest" ? "this_season" : "all_time";
				return q.view === "record" || q.view === "runs" ? { metric: q.view, by: "total", period } : q.view === "season" ? { metric: "record", by: "game", period } : null;
			},
		},
	},
	// Opponents' team names are theirs, not his.
	trust: "third-party",
	sources: [voloSeasons, voloRecent, voloNext],
	run: ({ view, span: which, limit }, ctx) => read(view, which, limit, ctx),
	toModel: (r) => (r ? ("none" in r ? { view: r.view, note: r.note } : { view: r.view, ...(r.model as object) }) : null),
	facts: (r) => (r ? r.facts : []),
	toText: (r) => (r ? r.text : "I can't reach my softball stats right now."),
	toWidget: (r) => {
		if (!r) return null;
		const c = r.card;
		return c.kind === "tally" ? tally.make(c.data) : c.kind === "calendar" ? calendar.make(c.data) : c.kind === "list" ? list.make(c.data) : series.make(c.data);
	},
	suggestions: [{ id: "softball.season", label: QUESTIONS[0]!.label, input: QUESTIONS[0]!.input }],
	templates: [{ id: "softball.ask", parse: askedBy(QUESTIONS) }],
	followups: (input) => QUESTIONS.filter((q) => q.input.view !== input.view || (q.input.span ?? "career") !== input.span),
});
