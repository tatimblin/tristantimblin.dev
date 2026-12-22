// A rows part: up to 20 rows (none is drawn "none": a month with no
// best day), each a title with what goes with it: a short
// lead on the left (a score, a month, a read count), a value on the right,
// a dim detail, a link or a post to open, a line of his own words, and in
// the images form a picture (a film's poster). What list@1, entries@1 and
// film@1 were, and wrapped@1's ranked lists. `label` names the rows when a
// card has more than one list ("top artists").

import * as z from "zod/mini";
import { Anchor, HttpsUrl, IsoDate, PartMeta, Slug } from "../cards/schema";
import { mediumDate } from "../format";
import { cap } from "../sanitize";

const Line = z.string().check(z.minLength(1));

/** The most rows, the most rows that quote a line, and a detail's length. */
const MAX_ROWS = 20;
const MAX_LINES = 8;
const MAX_DETAIL = 80;

export const Row = z.object({
	/** What it is: a place, a post, a day, "01 The Shins". */
	title: Line,
	/** The left column, a few characters: "9/10", "Nov 2023". */
	lead: z.optional(z.string().check(z.minLength(1), z.maxLength(16))),
	/** The day `lead` says, when it says one. */
	date: z.optional(IsoDate),
	/** The right column: "4.0 mi", "612 plays". */
	value: z.optional(Line),
	/** A dim line: "Peruvian · Madrid", "2 rides". A longer one (several
	 *  artists; an old list@1's, which had no cap) is cut to 80 with "…". */
	detail: z.optional(z.pipe(Line, z.transform((d) => cap(d, MAX_DETAIL)))),
	href: z.optional(HttpsUrl),
	/** A post (/txt/<slug>/) to open in the tray, and the line's section. */
	slug: z.optional(Slug),
	anchor: z.optional(Anchor),
	/** One line of his own words about it, and the sentence after it. */
	line: z.optional(Line),
	next: z.optional(Line),
	/** Its picture, in the images form: a film's poster (2:3), an album's
	 *  cover or an artist's photo (1:1), hotlinked. Decorative by default: the title names it. */
	media: z.optional(z.object({ src: HttpsUrl, ratio: z.union([z.literal(1), z.literal(2 / 3)]), alt: z.optional(Line) })),
	/** Its value as a share of the rows' largest, 0 to 1: a thin bar beside
	 *  the value of a row with one (a top artist's plays). Drawn, never said; a page
	 *  that doesn't know it draws the row plain. */
	bar: z.optional(z.number().check(z.gte(0), z.lte(1))),
});
export type Row = z.infer<typeof Row>;

/** A film as a row: its name, the day ("Nov 21, 2026"), its genre, its
 *  page and its poster (the movies tool's, and film@1's). */
export const filmRow = (f: { name: string; date: string; genre?: string; href?: string; poster?: string }): Row => ({
	title: f.name,
	lead: mediumDate(f.date),
	date: f.date,
	...(f.genre ? { detail: f.genre } : {}),
	...(f.href ? { href: f.href } : {}),
	...(f.poster ? { media: { src: f.poster, ratio: 2 / 3 } } : {}),
});

export const RowsPart = z.object({
	type: z.literal("rows"),
	...PartMeta,
	/** Dense (the default) draws no pictures; images draws each row's at
	 *  one size, an empty slot where a row has none, and one row's large,
	 *  with the lead, value and detail on one line under the title. */
	form: z.optional(z.enum(["dense", "images"])),
	rows: z
		.array(Row)
		.check(
			z.maxLength(MAX_ROWS),
			z.refine((rows) => rows.filter((r) => r.line).length <= MAX_LINES, `at most ${MAX_LINES} rows quote a line`),
		),
});
export type RowsPart = z.infer<typeof RowsPart>;
