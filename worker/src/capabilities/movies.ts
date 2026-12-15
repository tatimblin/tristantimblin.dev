// The films Tristan sees with his AMC A-List: what he's booked to see next,
// and what he's seen lately, each film its own card (film@1, with its
// poster). Only the films themselves for now: no counts, genres or
// favourites. The Data Worker answers (sources/amc.ts amcUpcoming and
// amcRecent); filmCard below is the one place its films become a card's.

import { z } from "zod";
import { askedBy, defineCapability, none, type None, type ToolContext } from "../core/capability";
import { listOf, shortDate } from "@whois/chat-protocol/format";
import { isHttpsUrl } from "@whois/chat-protocol/url";
import type { AmcFilm } from "@whois/domain/amc";
import { amcRecent, amcUpcoming } from "../sources/amc";
import { film } from "@whois/chat-protocol/cards";

export const WHEN = ["next", "recent"] as const;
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

/** The films, or nothing booked or seen yet. */
type MoviesResult = { when: When } & ({ films: FilmCard[] } | None);

/** "Hamnet on Saturday, Dec 19". */
const on = (f: FilmCard) => `${f.name} on ${f.day}, ${shortDate(f.date)}`;
/** The template sentence. */
function moviesText(r: Exclude<MoviesResult, None> | null): string {
	if (!r) return "I can't reach my movie log right now.";
	// Never empty: an empty answer is none.
	const [first, ...rest] = r.films as [FilmCard, ...FilmCard[]];
	if (r.when === "next") return `I'm booked to see ${on(first)}${rest.length ? `, then ${listOf(rest.map(on))}` : ""}.`;
	return rest.length ? `Lately I've seen ${listOf(r.films.map(on))}.` : `The last movie I saw was ${on(first)}.`;
}

async function read(when: When, limit: number, ctx: ToolContext): Promise<MoviesResult> {
	const { films } = when === "next" ? await ctx.load(amcUpcoming) : await ctx.load(amcRecent, { limit });
	if (films.length) return { when, films: films.slice(0, limit).map(filmCard) };
	if (when === "next")
		return { when, ...none("I don't have any movies booked right now.", "Nothing booked: say so plainly, never guess a film. You may offer the latest film he's seen (movies with when \"recent\").") };
	return { when, ...none("My movie log has nothing in it yet.", "Nothing seen yet: say so plainly, never guess a film.") };
}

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
	route:
		"Movies he's booked to see or has seen at AMC go to movies (when \"next\" for what's booked, \"recent\" for what he's seen), one card a film: with nothing booked, say so and never guess one; you may offer the latest film he's seen.",
	description:
		"The movies Tristan sees with his AMC A-List, one card a film with its poster. when \"next\": what he's booked to see, soonest first (nothing booked is an empty answer: say so). when \"recent\": the films he's seen, newest first. limit: how many films, 1 to 3.",
	input: z
		.object({
			when: z.enum(WHEN).describe("\"next\" for bookings ahead, \"recent\" for films already seen."),
			limit: z.literal(FILM_LIMITS).default(3).describe("How many films: 3 unless the question asks for one (\"the last movie you saw\")."),
		})
		.strict(),
	// Film titles are AMC's and TMDB's, not his.
	trust: "third-party",
	sources: [amcUpcoming, amcRecent],
	run: ({ when, limit }, ctx) => read(when, limit, ctx),
	toModel: (r) =>
		r
			? "none" in r
				? { when: r.when, films: [], note: r.note }
				: { when: r.when, films: r.films.map(({ name, date, day, genre }) => ({ name, date, day, ...(genre ? { genre } : {}) })) }
			: null,
	facts: (r) => (!r ? [] : r.films.flatMap((f) => [f.name, f.date, shortDate(f.date), f.day, ...(f.genre ? [f.genre] : [])])),
	toText: (r) => moviesText(r),
	toWidget: (r) =>
		r
			? r.films.map((f) =>
					film.make({
						name: "amc",
						title: r.when === "next" ? "AMC · next" : "AMC · seen",
						film: f.name,
						when: r.when === "next" ? "upcoming" : "seen",
						date: f.date,
						day: f.day,
						...(f.genre ? { genre: f.genre } : {}),
						...(f.poster ? { poster: f.poster } : {}),
						...(f.href ? { href: f.href } : {}),
					}),
				)
			: null,
	suggestions: [{ id: "movies.next", label: QUESTIONS[0]!.label, input: QUESTIONS[0]!.input }],
	templates: [{ id: "movies.ask", parse: askedBy(QUESTIONS) }],
	followups: () => QUESTIONS,
});
