// kind "film" v1: one movie at AMC, seen or booked: its name, the day, its
// genre, its poster and its IMDb page. One card a film: "what have you seen
// lately?" draws up to three. The poster is the point of the card on the
// page; a terminal can't draw it, so the ANSI card is the words.
//
//   ╭┄ amc · seen ┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄╮
//   ┆ You Can See Everything         ┆   (linked to IMDb)
//   ┆ Saturday, November 21, 2026    ┆
//   ┆ Drama                          ┆
//   ╰┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄╯

import { z } from "zod";
import { longDate } from "../core/format";
import { HttpsUrl } from "../core/url";
import { frame, type Row } from "./ansi";
import { defineWidget } from "./define";
import { WidgetName } from "./stat";
import { IsoDate } from "./tally";

export const FilmData = z.object({
	name: WidgetName.optional(),
	/** The film's name. */
	title: z.string().min(1),
	/** Seen already, or booked ahead. */
	when: z.enum(["seen", "upcoming"]),
	/** The showing's day: "2026-11-21", "Saturday". */
	date: IsoDate,
	day: z.string().min(1),
	genre: z.string().min(1).optional(),
	/** The poster, 2:3, hotlinked (TMDB's image CDN or AMC's). */
	poster: HttpsUrl.optional(),
	/** The film's IMDb page. */
	href: HttpsUrl.optional(),
});
export type FilmData = z.infer<typeof FilmData>;

/** "Saturday, November 21, 2026". */
export const filmDay = (d: Pick<FilmData, "date" | "day">) => `${d.day}, ${longDate(d.date)}`;

export const film = defineWidget({
	kind: "film",
	v: 1,
	schema: FilmData,
	// "You Can See Everything: seen Saturday, November 21, 2026 (Drama)"
	text: (d) => `${d.title}: ${d.when === "seen" ? "seen" : "booked for"} ${filmDay(d)}${d.genre ? ` (${d.genre})` : ""}`,
	ansi: (d, ctx) => {
		const rows: Row[] = [[{ text: d.title, tone: "bold", href: d.href }], [{ text: filmDay(d), tone: "dim" }]];
		if (d.genre) rows.push([{ text: d.genre, tone: "dim" }]);
		return frame(d.when === "seen" ? "amc · seen" : "amc · booked", rows, ctx);
	},
});
