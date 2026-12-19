// The films Tristan sees with his AMC A-List: what he's booked to see next,
// what he's seen lately, and whether he's seen one film ("have you seen
// Dune?"), each film its own card (film@1, with its poster). Only the films
// themselves: no counts by genre or favourites, no theatre (the homepage
// card shows none). The Data Worker answers (sources/amc.ts amcUpcoming,
// amcRecent and amcFilm); filmCard below is the one place its films become
// a card's. The log is his AMC visits only: a film not in it is one he
// hasn't seen at the theater, never one he's never seen.

import { z } from "zod";
import { askedBy, defineCapability, none, type None, type ToolContext } from "../core/capability";
import { longDate, monthYear, shortDate } from "@whois/chat-protocol/format";
import { isHttpsUrl } from "@whois/chat-protocol/url";
import type { AmcFilm } from "@whois/domain/amc";
import { titleKey, titleMatch } from "@whois/domain/amc-rules";
import { amcFilm, amcRecent, amcUpcoming } from "../sources/amc";
import { film } from "@whois/chat-protocol/cards";

export const WHEN = ["next", "recent", "film"] as const;
export type When = (typeof WHEN)[number];

/** How many films one answer may show: a card each. */
const FILM_LIMITS = [1, 2, 3] as const;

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

/** The films, or nothing booked or seen yet. */
type MoviesResult = ({ when: Exclude<When, "film"> } & ({ films: FilmCard[] } | None)) | Looked | ({ when: "film"; asked: string } & None);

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
	return `The last movie I saw was ${on(first)}.`;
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
				"No AMC showing of this title, seen or booked. The log is only his AMC A-List theater visits: say he hasn't seen it at the theater (or that it isn't in his AMC log), never that he's never watched it.",
				[asked],
			),
		};
	}
	const latest = found.showings.at(-1)!;
	const first = found.showings[0]!;
	const film = filmCard({ name: found.name, date: latest.date, day: latest.day, genre: found.genre, imdb: found.imdb, poster: found.poster });
	return { when: "film", asked, today: ctx.today, seen: { film, times: found.showings.length, first: { date: first.date, day: first.day } }, booked, others };
}

async function read(when: When, limit: number, title: string | null, ctx: ToolContext): Promise<MoviesResult> {
	if (when === "film") {
		if (!title?.trim() || !titleKey(title)) return { when, asked: "", ...none("Which movie?", "No film named: ask which one.") };
		return lookUp(title.trim(), ctx);
	}
	const { films } = when === "next" ? await ctx.load(amcUpcoming) : await ctx.load(amcRecent, { limit });
	if (films.length) return { when, films: films.slice(0, limit).map(filmCard) };
	if (when === "next")
		return { when, ...none("I don't have any movies booked right now.", "Nothing booked. list(movies) has the latest film he's seen.") };
	return { when, ...none("My movie log has nothing in it yet.", "Nothing seen yet.") };
}

/** A film's card: seen (how many times in its header) or booked. */
const card = (f: FilmCard, when: "seen" | "upcoming", title: string) =>
	film.make({
		name: "amc",
		title,
		film: f.name,
		when,
		date: f.date,
		day: f.day,
		...(f.genre ? { genre: f.genre } : {}),
		...(f.poster ? { poster: f.poster } : {}),
		...(f.href ? { href: f.href } : {}),
	});

/** What the model reads of a film. */
const brief = ({ name, date, day, genre }: FilmCard) => ({ name, date, day, ...(genre ? { genre } : {}) });
/** A film's words a sentence may use. */
const filmFacts = (f: FilmCard, today: string) => [f.name, f.date, shortDate(f.date), longDate(f.date), monthYear(f.date), f.date.slice(0, 4), f.day, seenOn(f.date, today), ...(f.genre ? [f.genre] : [])];

const MoviesInput = z
	.object({
		when: z.enum(WHEN).default("recent"),
		limit: z.literal(FILM_LIMITS).default(3),
		film: z.string().min(1).max(120).nullable().default(null),
	})
	.strict();

/** The questions that run it free, offered after each other: what's
 *  booked, what he's seen lately, the last one he saw. */
const QUESTIONS: { label: string; input: { when: (typeof WHEN)[number]; limit?: (typeof FILM_LIMITS)[number] } }[] = [
	{ label: "what movie are you seeing next?", input: { when: "next" as const } },
	{ label: "what movies have you seen lately?", input: { when: "recent" as const, limit: 3 as const } },
	{ label: "what's the last movie you saw?", input: { when: "recent" as const, limit: 1 as const } },
];

export const movies = defineCapability({
	name: "movies",
	topic: "the movies he sees",
	hint: "what I'm seeing next at the movies",
	tree: { name: "movies", emoji: "🍿", brief: "AMC tickets, seen and upcoming" },
	description: "The movies Tristan sees at the theater with his AMC A-List, one card a film with its poster: what he's booked next, what he's seen lately, or one film by title.",
	input: MoviesInput,
	// next is now(movies), recent list(movies), film find(movies).
	tool: false,
	verbs: {
		list: {
			answers: "the films he's seen lately at AMC, 1 to 3 (3 unless the question asks for one: \"the last movie you saw\")",
			example: "what have you seen lately?",
			takes: { sort: ["newest"] },
			in: ({ limit }) => ({ when: "recent" as const, limit: Math.min(limit ?? 3, 3) as (typeof FILM_LIMITS)[number] }),
			out: (q) => (q.when === "recent" ? { sort: "newest", limit: q.limit } : null),
		},
		now: { answers: "the next film he's booked to see at AMC; nothing booked is an empty answer", example: "what movie are you seeing next?", in: () => ({ when: "next" as const }), out: (q) => (q.when === "next" ? {} : null) },
		find: {
			answers: "whether he's seen a film at AMC (or what he thought of it): when, how many times, and a booking ahead; no match means not at the theater (the log is only AMC visits), not never",
			example: "have you seen Dune?",
			in: ({ query }) => ({ when: "film" as const, film: query }),
			out: (q) => (q.when === "film" && q.film ? { query: q.film } : null),
		},
	},
	// Film titles are AMC's and TMDB's, not his.
	trust: "third-party",
	sources: [amcUpcoming, amcRecent, amcFilm],
	run: ({ when, limit, film: title }, ctx) => read(when, limit, title, ctx),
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
		return "none" in r ? { when: r.when, films: [], note: r.note } : { when: r.when, films: r.films.map(brief) };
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
		return r.films.flatMap((f) => [f.name, f.date, shortDate(f.date), f.day, ...(f.genre ? [f.genre] : [])]);
	},
	toText: (r) => moviesText(r),
	toWidget: (r) => {
		if (!r) return null;
		if (r.when === "film") {
			const seen = r.seen ? [card(r.seen.film, "seen", r.seen.times === 1 ? "AMC · seen" : `AMC · seen ${timesWord(r.seen.times)}`)] : [];
			return [...seen, ...(r.booked ? [card(r.booked, "upcoming", "AMC · next")] : [])];
		}
		return r.films.map((f) => card(f, r.when === "next" ? "upcoming" : "seen", r.when === "next" ? "AMC · next" : "AMC · seen"));
	},
	suggestions: [{ id: "movies.next", label: QUESTIONS[0]!.label, input: QUESTIONS[0]!.input }],
	templates: [{ id: "movies.ask", parse: askedBy(QUESTIONS) }],
	followups: () => QUESTIONS,
});
