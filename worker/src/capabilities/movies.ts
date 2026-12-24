// The films Tristan sees with his AMC A-List: what he's booked to see
// next, what he's seen lately or over a month, a year or a period, and
// whether he's seen one film ("have you seen Dune?"), as rows with
// their posters (card@1): the films seen lately one card, the bookings
// another (one film's poster large, as a film looked up). Only the
// films themselves: no counts by genre or favourites, no theatre (the
// homepage card shows none). The Data Worker answers (sources/amc.ts
// amcUpcoming, amcRecent and amcFilm); filmCard below is the one place
// its films become the data a row is made of (filmsCard makes the
// card). The log is his AMC visits only: a film not in it is one he
// hasn't seen at the theater, never one he's never seen.

import { askedBy, defineCapability, none, VERB_INPUT, type None, type ToolContext, type VerbCall, type VerbInput } from "../core/capability";
import { longDate, monthLabel, monthYear, shortDate } from "@whois/chat-protocol/format";
import { isHttpsUrl } from "@whois/chat-protocol/url";
import type { AmcFilm } from "@whois/domain/amc";
import { titleKey, titleMatch } from "@whois/domain/amc-rules";
import { addDays, monthEnd, PERIOD_LABEL, PERIODS, periodRange, type Period } from "@whois/domain/time";
import { amcFilm, amcRecent, amcUpcoming } from "../sources/amc";
import { card } from "@whois/chat-protocol/cards";
import { filmRow } from "@whois/chat-protocol/parts/rows";

/** The films an answer shows with no number asked: the latest, or a span's.
 *  A number asked is what it shows (list takes up to 20, a card's most rows). */
const LATEST = 3;
const IN_SPAN = 10;

/** The periods list takes: today's film is a booking still, never seen. */
const SEEN_PERIODS = PERIODS.filter((p) => p !== "today");

/** The days a list call asks for, and how a sentence says them: "in October
 *  2026", "last month". */
interface Span {
	from: string;
	to: string;
	label: string;
	/** It isn't over yet. */
	open: boolean;
}

/** Why a list call's span doesn't fit: one not begun, or two at once. */
function spanMiss({ month, year, period }: { month: string | null; year: number | null; period: string | null }, today: string): string | undefined {
	const booked = "now has what he's booked to see";
	if (month && month > today.slice(0, 7)) return `month: one that has begun; ${booked}`;
	if (year && year > Number(today.slice(0, 4))) return `year: one that has begun; ${booked}`;
	if (month && year && !month.startsWith(`${year}-`)) return "year: month has its own year, leave this out";
	if ((month || year) && period && period !== "all_time") return `period: not with a ${month ? "month" : "year"}, ask one or the other`;
}

/** A list call's span; null for the whole log (all_time, or none named). */
function spanOf(q: Extract<VerbInput, { verb: "list" }>, today: string): Span | null {
	const span = (from: string, to: string, label: string): Span => ({ from, to, label, open: to >= today });
	if (q.month) return span(`${q.month}-01`, monthEnd(q.month), `in ${monthLabel(q.month)}`);
	if (q.year) return span(`${q.year}-01-01`, `${q.year}-12-31`, `in ${q.year}`);
	if (!q.period) return null;
	// The log's last day is yesterday: the rolling periods end there.
	const { from, to } = periodRange(q.period as Period, today, { end: addDays(today, -1) });
	const label = PERIOD_LABEL[q.period as Period];
	return from ? span(from, to, label.startsWith("the ") ? `in ${label}` : label) : null;
}

/** One film as its card shows it: the film's name, when, and its links. */
interface FilmCard {
	name: string;
	date: string;
	day: string;
	genre?: string;
	poster?: string;
	href?: string;
}

/** The IMDb title page for an id ("tt0816692"); none for anything else. */
const imdbPage = (id: string | null | undefined) => (id && /^tt\d+$/.test(id) ? `https://www.imdb.com/title/${id}/` : undefined);

/** A Data Worker film as a card's data: an https poster only, an IMDb id as
 *  its page, and no genre for "Other" (the bucket for unknown); recent's
 *  theatre, which no card shows, is dropped. */
export function filmCard(f: AmcFilm): FilmCard {
	const href = imdbPage(f.imdb);
	return {
		name: f.name,
		date: f.date,
		day: f.day,
		...(f.genre && f.genre !== "Other" ? { genre: f.genre } : {}),
		...(isHttpsUrl(f.poster) ? { poster: f.poster } : {}),
		...(href ? { href } : {}),
	};
}

/** One film looked up by title: when he saw it (the latest showing, how
 *  many in all), and a booking ahead of it. At least one of the two. */
interface Looked {
	when: "film";
	asked: string;
	/** The day it was asked: a sentence drops this year's year. */
	today: string;
	seen: { film: FilmCard; times: number; first: { date: string; day: string } } | null;
	booked: FilmCard | null;
	/** Other films the title might mean, most recently seen first. */
	others: string[];
}

/** The films seen: the latest `films`, of `total` in the span (or the log). */
interface Seen {
	when: "recent";
	films: FilmCard[];
	total: number;
	/** The span asked, as a sentence says it. */
	span: string | null;
	today: string;
}

/** The films, or nothing booked or seen yet. */
type MoviesResult = { when: "next"; films: FilmCard[] } | Seen | ({ when: "next" | "recent" } & None) | Looked | ({ when: "film"; asked: string } & None);

/** "Hamnet on Saturday, Dec 19". */
const on = (f: FilmCard) => `${f.name} on ${f.day}, ${shortDate(f.date)}`;
/** When he saw it, as a sentence says it: "on Tuesday, Dec 8" this year,
 *  else "in Mar 2024". */
const seenOn = (date: string, today: string) => (date.slice(0, 4) === today.slice(0, 4) ? `on ${shortDate(date)}` : `in ${monthYear(date)}`);
/** "once", "twice", "3 times". */
const timesWord = (n: number) => (n === 1 ? "once" : n === 2 ? "twice" : `${n} times`);

/** The template sentence. */
function moviesText(r: Exclude<MoviesResult, None> | null): string {
	if (!r) return "I can't reach my movie log right now.";
	if (r.when === "film") {
		const { seen, booked, today } = r;
		const again = !booked ? "" : booked.name === seen?.film.name ? `, and I'm booked to see it again on ${booked.day}, ${shortDate(booked.date)}` : `, and I'm booked to see ${on(booked)}`;
		if (!seen) return `Not yet, but I'm booked to see ${on(booked!)}.`;
		const f = seen.film;
		if (seen.times === 1) return `Yes, I saw ${f.name} at AMC ${seenOn(f.date, today)}${again}.`;
		return `Yes, I've seen ${f.name} ${timesWord(seen.times)} at AMC, most recently ${seenOn(f.date, today)}${again}.`;
	}
	// Never empty: an empty answer is none.
	const [first, ...rest] = r.films as [FilmCard, ...FilmCard[]];
	// The card shows every film: the next or the last is the answer.
	if (r.when === "next") return `I'm booked to see ${on(first)}${rest.length ? " next" : ""}.`;
	return `The last movie I saw${r.span ? ` ${r.span}` : ""} was ${on(first)}.`;
}

/** "have you seen <title>?": his showings of it (the Data Worker's match;
 *  several films, the most recently seen), and a booking ahead of it. */
async function lookUp(asked: string, ctx: ToolContext): Promise<MoviesResult> {
	const [hit, { films: ahead }] = await Promise.all([ctx.load(amcFilm, { name: asked }), ctx.load(amcUpcoming)]);
	let found = hit;
	let others: string[] = [];
	if (!hit.found && hit.candidates.length) {
		found = await ctx.load(amcFilm, { name: hit.candidates[0]! });
		others = hit.candidates.slice(1);
	}
	const want = titleKey(asked);
	const named = found.found ? titleKey(found.name) : null;
	// A booking of the film he saw, else of the title asked: an exact title first, soonest.
	const ranked = ahead
		.map((f) => ({ f, m: named && titleKey(f.name) === named ? "exact" : titleMatch(want, f.name) }))
		.filter((x) => x.m)
		.sort((a, b) => (a.m === b.m ? 0 : a.m === "exact" ? -1 : 1));
	const booked = ranked[0] ? filmCard(ranked[0].f) : null;
	if (!found.found) {
		if (booked) return { when: "film", asked, today: ctx.today, seen: null, booked, others: [] };
		return {
			when: "film",
			asked,
			...none(
				`I haven't seen ${asked} at the theater. My movie log only has my AMC visits.`,
				"No AMC showing of this title, seen or booked. The log is only his AMC A-List theater visits: say he hasn't seen it at the theater (or that it isn't in his AMC log), never that he's never watched it. find matches titles only: if what was asked describes a film (its style, plot, who's in it, when he saw it), list his films instead (limit 20, or the month) and pick the one that fits from what you know of them.",
				[asked],
			),
		};
	}
	const latest = found.showings.at(-1)!;
	const first = found.showings[0]!;
	const film = filmCard({ name: found.name, date: latest.date, day: latest.day, genre: found.genre, imdb: found.imdb, poster: found.poster });
	return { when: "film", asked, today: ctx.today, seen: { film, times: found.showings.length, first: { date: first.date, day: first.day } }, booked, others };
}

/** The films booked, soonest first. */
async function booked(ctx: ToolContext): Promise<MoviesResult> {
	const { films } = await ctx.load(amcUpcoming);
	if (films.length) return { when: "next", films: films.slice(0, LATEST).map(filmCard) };
	return { when: "next", ...none("I don't have any movies booked right now.", "Nothing booked. list(movies) has the latest film he's seen.") };
}

/** For a day with no film on it: the reply's dates must be the log's. */
const DAY_ASKED = 'If he was asked about a day with no film, say "not that day", without repeating its date.';

/** The films seen, newest first: the latest, or a span's. */
async function seen(q: Extract<VerbInput, { verb: "list" }>, ctx: ToolContext): Promise<MoviesResult> {
	const span = spanOf(q, ctx.today);
	const { total, films } = await ctx.load(amcRecent, { limit: q.limit ?? LATEST, ...(span ? { from: span.from, to: span.to } : {}) });
	if (films.length) return { when: "recent", films: films.map(filmCard), total, span: span?.label ?? null, today: ctx.today };
	if (span)
		return {
			when: "recent",
			...none(
				span.open ? `I haven't seen a movie at AMC ${span.label} yet.` : `I didn't see a movie at AMC ${span.label}.`,
				`No AMC visit ${span.label}${span.open ? " so far (a film today or later is a booking: now(movies))" : ""}. The log is only his AMC A-List theater visits: never that he watched nothing. ${DAY_ASKED}`,
				[span.label],
			),
		};
	return { when: "recent", ...none("My movie log has nothing in it yet.", "Nothing seen yet.") };
}

/** "have you seen <title>?", or which one, with none named. */
async function film(title: string, ctx: ToolContext): Promise<MoviesResult> {
	if (!titleKey(title)) return { when: "film", asked: "", ...none("Which movie?", "No film named: ask which one.") };
	return lookUp(title.trim(), ctx);
}

/** Films as one card, a row each with its poster (one film's large):
 *  seen (how many times in its header) or booked. */
const filmsCard = (title: string, films: FilmCard[]) => card.make({ name: "amc", title, parts: [{ type: "rows", source: "movies", form: "images", rows: films.map(filmRow) }] });

/** What the model reads of a film. */
const brief = ({ name, date, day, genre }: FilmCard) => ({ name, date, day, ...(genre ? { genre } : {}) });
/** A film's words a sentence may use. */
const filmFacts = (f: FilmCard, today: string) => [f.name, f.date, shortDate(f.date), longDate(f.date), monthYear(f.date), f.date.slice(0, 4), f.day, seenOn(f.date, today), ...(f.genre ? [f.genre] : [])];

/** The questions that run it free, offered after each other: what's
 *  booked, what he's seen lately, the last one he saw. */
const QUESTIONS: { label: string; input: VerbCall }[] = [
	{ label: "what movie are you seeing next?", input: { verb: "now" } },
	{ label: "what movies have you seen lately?", input: { verb: "list", sort: "newest" } },
	{ label: "what's the last movie you saw?", input: { verb: "list", sort: "newest", limit: 1 } },
];

export const movies = defineCapability({
	name: "movies",
	topic: "the movies he sees",
	tree: { name: "movies", emoji: "🍿", brief: "AMC tickets, seen and upcoming" },
	description: "The movies Tristan sees at the theater with his AMC A-List, one card a film with its poster: what he's booked next, what he's seen lately or over a month, a year or a period, or one film by title.",
	input: VERB_INPUT,
	tool: false,
	verbs: {
		list: {
			answers: "the films he's seen at AMC, newest first, with their dates: the latest 3, or the number asked (1 for \"the last movie you saw\"), or those of a month, a year or a period, for a day its month (Halloween: that October). For a film described and not named (\"the claymation one\"), limit 20, and pick it from what you know of the films; not among them, look a year at a time",
			example: "what have you seen lately?",
			takes: { sort: ["newest"], period: SEEN_PERIODS },
			named: ["month", "year"],
			usual: { limit: ({ month, year, period }) => (month || year || (period && period !== "all_time") ? IN_SPAN : LATEST) },
			check: spanMiss,
		},
		now: { answers: "the next film he's booked to see at AMC; nothing booked is an empty answer", example: "what movie are you seeing next?" },
		find: {
			answers: "whether he's seen a film at AMC, by its title (or what he thought of it): when, how many times, and a booking ahead; no match means not at the theater (the log is only AMC visits), not never",
			example: "have you seen Dune?",
		},
	},
	// Film titles are AMC's and TMDB's, not his.
	trust: "third-party",
	sources: [amcUpcoming, amcRecent, amcFilm],
	run: (q, ctx) => (q.verb === "find" ? film(q.query, ctx) : q.verb === "list" ? seen(q, ctx) : booked(ctx)),
	toModel: (r) => {
		if (!r) return null;
		if (r.when === "film") {
			if ("none" in r) return { when: r.when, asked: r.asked, seen: null, booked: null, note: r.note };
			return {
				when: r.when,
				asked: r.asked,
				seen: r.seen ? { ...brief(r.seen.film), times: r.seen.times, first: r.seen.first } : null,
				booked: r.booked ? brief(r.booked) : null,
				...(r.others.length ? { others: r.others } : {}),
				note:
					"seen: his AMC showings of it (date and day the latest); booked: a showing ahead. The log is only AMC theater visits. He keeps no ratings or reviews: for what he thought, say when he saw it (and how often), never an opinion." +
					(r.others.length ? " others: other films the title might mean, which he's also seen." : ""),
			};
		}
		if ("none" in r) return { when: r.when, films: [], note: r.note };
		const films = r.films.map(brief);
		if (r.when === "next") return { when: r.when, films };
		const { span, total } = r;
		return { when: r.when, ...(span ? { span } : {}), total, films, note: `total: his AMC visits ${span ?? "in the whole log"}${total > films.length ? `; films: only the latest ${films.length} of them, the rest by year or month` : ""}.${span ? ` ${DAY_ASKED}` : ""}` };
	},
	facts: (r) => {
		if (!r) return [];
		if (r.when === "film") {
			const today = r.today;
			const n = r.seen?.times;
			return [
				r.asked,
				...(r.seen ? [...filmFacts(r.seen.film, today), n!, timesWord(n!), r.seen.first.date, r.seen.first.day, shortDate(r.seen.first.date), monthYear(r.seen.first.date)] : []),
				...(r.booked ? filmFacts(r.booked, today) : []),
				...r.others,
			];
		}
		if (r.when === "recent") return [...r.films.flatMap((f) => filmFacts(f, r.today)), r.total, r.films.length, ...(r.span ? [r.span] : [])];
		return r.films.flatMap((f) => [f.name, f.date, shortDate(f.date), f.day, ...(f.genre ? [f.genre] : [])]);
	},
	toText: (r) => moviesText(r),
	toWidget: (r) => {
		if (!r) return null;
		if (r.when === "film") {
			const seen = r.seen ? [filmsCard(r.seen.times === 1 ? "AMC · seen" : `AMC · seen ${timesWord(r.seen.times)}`, [r.seen.film])] : [];
			return [...seen, ...(r.booked ? [filmsCard("AMC · next", [r.booked])] : [])];
		}
		// Every film the answer read, one card: one booking's poster large.
		return filmsCard(r.when === "next" ? "AMC · next" : `AMC · seen${r.span ? ` ${r.span}` : ""}`, r.films);
	},
	offers: (r) => ({ key: r.when === "film" ? [...(r.seen ? ["seen"] : []), "next"] : r.when }),
	suggestions: [{ id: "movies.next", label: QUESTIONS[0]!.label, input: QUESTIONS[0]!.input }],
	templates: [{ id: "movies.ask", parse: askedBy(QUESTIONS) }],
	followups: () => QUESTIONS,
});
