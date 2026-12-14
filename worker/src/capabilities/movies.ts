// The films Tristan sees with his AMC A-List: what he's booked to see next,
// and what he's seen lately, each film its own card (film@1, with its
// poster). Only the films themselves for now: no counts, genres or
// favourites. The Data Worker answers (sources/amc.ts amcUpcoming and
// amcRecent, the one place its shape is read).
//
// Worker-only, as activity is: no link in the opening and no suggestion
// button, since the page's in-browser fallback can't reach the Data Worker.

import { z } from "zod";
import { defineCapability, type ToolContext } from "../core/capability";
import { shortDate } from "@whois/chat-protocol/format";
import { amcRecent, amcUpcoming, type FilmCard } from "../sources/amc";
import { film } from "@whois/chat-protocol/cards";

export const WHEN = ["next", "recent"] as const;
export type When = (typeof WHEN)[number];

/** How many films one answer may show: a card each. */
export const FILM_LIMITS = [1, 2, 3] as const;

export interface MoviesResult {
	when: When;
	films: FilmCard[];
}

/** "Hamnet on Saturday, Dec 19". */
const on = (f: FilmCard) => `${f.name} on ${f.day}, ${shortDate(f.date)}`;
/** "a, b and c". */
const and = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}` : (xs[0] ?? ""));

/** The template sentence. */
export function moviesText(r: MoviesResult | null): string {
	if (!r) return "I can't reach my movie log right now.";
	const [first, ...rest] = r.films;
	if (r.when === "next") {
		if (!first) return "I don't have any movies booked right now.";
		return `I'm booked to see ${on(first)}${rest.length ? `, then ${and(rest.map(on))}` : ""}.`;
	}
	if (!first) return "My movie log has nothing in it yet.";
	return rest.length ? `Lately I've seen ${and(r.films.map(on))}.` : `The last movie I saw was ${on(first)}.`;
}

async function read(when: When, limit: number, ctx: ToolContext): Promise<MoviesResult> {
	if (when === "next") return { when, films: (await ctx.load(amcUpcoming)).films.slice(0, limit) };
	return { when, films: (await ctx.load(amcRecent, { limit })).films.slice(0, limit) };
}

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
			? {
					when: r.when,
					films: r.films.map(({ name, date, day, genre }) => ({ name, date, day, ...(genre ? { genre } : {}) })),
					...(r.when === "next" && !r.films.length
						? { note: "Nothing booked: say so plainly, never guess a film. You may offer the latest film he's seen (movies with when \"recent\")." }
						: {}),
				}
			: null,
	facts: (r) => (r ? r.films.flatMap((f) => [f.name, f.date, shortDate(f.date), f.day, ...(f.genre ? [f.genre] : [])]) : []),
	toText: (r) => moviesText(r),
	toWidget: (r) =>
		r?.films.length
			? r.films.map((f) =>
					film.make({
						name: "amc",
						title: f.name,
						when: r.when === "next" ? "upcoming" : "seen",
						date: f.date,
						day: f.day,
						...(f.genre ? { genre: f.genre } : {}),
						...(f.poster ? { poster: f.poster } : {}),
						...(f.href ? { href: f.href } : {}),
					}),
				)
			: null,
	suggestions: [],
});
