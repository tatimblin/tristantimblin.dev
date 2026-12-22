// kind "film" v1: one movie at AMC, seen or booked: its name, the day, its
// genre, its poster and its IMDb page, a card a film. The movies tool now
// draws films as rows (card@1, `filmRow`); an old film@1 still draws, as a
// one-row images card (../parts/upgrade.ts).
//
//   ╭┄ AMC · seen ┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄╮
//   ┆ You Can See Everything         ┆   (linked to IMDb)
//   ┆ Saturday, November 21, 2026    ┆
//   ┆ Drama                          ┆
//   ╰┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄╯

import * as z from "zod/mini";
import { longDate, shortDate } from "../format";
import type { Row } from "../parts/rows";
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
	// "You Can See Everything: seen Saturday, November 21, 2026 (Drama)"
	text: (d) => `${d.film}: ${d.when === "seen" ? "seen" : "booked for"} ${filmDay(d)}${d.genre ? ` (${d.genre})` : ""}`,
});

/** A film as a row: its name, the day ("Sat, Nov 21"), its genre, its IMDb
 *  page and its poster. The movies tool's rows, and film@1's upgrade. */
export const filmRow = (f: { film: string; date: string; day: string; genre?: string; poster?: string; href?: string }): Row => ({
	title: f.film,
	lead: `${f.day.slice(0, 3)}, ${shortDate(f.date)}`,
	date: f.date,
	...(f.genre ? { detail: f.genre } : {}),
	...(f.href ? { href: f.href } : {}),
	...(f.poster ? { media: { src: f.poster, ratio: 2 / 3 } } : {}),
});
