// kind "film" v1: one movie at AMC, seen or booked: its name, the day, its
// genre, its poster and its IMDb page. One card a film: "what have you seen
// lately?" draws up to three. The poster is the point of the card on the
// page; its text is the words.
//
//   ╭┄ AMC · seen ┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄╮
//   ┆ You Can See Everything         ┆   (linked to IMDb)
//   ┆ Saturday, November 21, 2026    ┆
//   ┆ Drama                          ┆
//   ╰┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄╯

import * as z from "zod/mini";
import { longDate } from "../format";
import { defineCard } from "./define";
import { HttpsUrl, IsoDate, WidgetName } from "./schema";

export const FilmData = z.object({
	name: z.optional(WidgetName),
	/** The header: "AMC · next", "AMC · seen". */
	title: z.string().check(z.minLength(1)),
	/** The film's name. */
	film: z.string().check(z.minLength(1)),
	/** Seen already, or booked ahead. */
	when: z.enum(["seen", "upcoming"]),
	/** The showing's day: "2026-11-21", "Saturday". */
	date: IsoDate,
	day: z.string().check(z.minLength(1)),
	genre: z.optional(z.string().check(z.minLength(1))),
	/** The poster, 2:3, hotlinked (TMDB's image CDN or AMC's). */
	poster: z.optional(HttpsUrl),
	/** The film's IMDb page. */
	href: z.optional(HttpsUrl),
});
export type FilmData = z.infer<typeof FilmData>;

/** "Saturday, November 21, 2026". */
const filmDay = (d: Pick<FilmData, "date" | "day">) => `${d.day}, ${longDate(d.date)}`;

export const film = defineCard({
	kind: "film",
	v: 1,
	schema: FilmData,
	media: { field: "poster", ratio: 2 / 3, alt: "film" },
	// "You Can See Everything: seen Saturday, November 21, 2026 (Drama)"
	text: (d) => `${d.film}: ${d.when === "seen" ? "seen" : "booked for"} ${filmDay(d)}${d.genre ? ` (${d.genre})` : ""}`,
});
