// A rows part: 1 to 20 rows, each a title with what goes with it: a short
// lead on the left (a score, a month, a read count), a value on the right,
// a dim detail, a link or a post to open, and a line of his own words. What
// list@1 and entries@1 were, and wrapped@1's ranked lists. `label` names
// the rows when a card has more than one list ("top artists").

import * as z from "zod/mini";
import { Anchor, HttpsUrl, IsoDate, Slug } from "../cards/schema";

const Line = z.string().check(z.minLength(1));

/** The most rows, and the most rows that quote a line. */
export const MAX_ROWS = 20;
export const MAX_LINES = 8;

export const Row = z.object({
	/** What it is: a place, a post, a day, "01 The Shins". */
	title: Line,
	/** The left column, a few characters: "9/10", "Nov 2023". */
	lead: z.optional(z.string().check(z.minLength(1), z.maxLength(16))),
	/** The day `lead` says, when it says one. */
	date: z.optional(IsoDate),
	/** The right column: "4.0 mi", "612 plays". */
	value: z.optional(Line),
	/** A dim line: "Peruvian · Madrid", "2 rides". */
	detail: z.optional(z.string().check(z.minLength(1), z.maxLength(80))),
	href: z.optional(HttpsUrl),
	/** A post (/txt/<slug>/) to open in the tray, and the line's section. */
	slug: z.optional(Slug),
	anchor: z.optional(Anchor),
	/** One line of his own words about it, and the sentence after it. */
	line: z.optional(Line),
	next: z.optional(Line),
});
export type Row = z.infer<typeof Row>;

export const RowsPart = z.object({
	type: z.literal("rows"),
	/** "top artists": a caption over the rows. */
	label: z.optional(Line),
	rows: z
		.array(Row)
		.check(
			z.minLength(1),
			z.maxLength(MAX_ROWS),
			z.refine((rows) => rows.filter((r) => r.line).length <= MAX_LINES, `at most ${MAX_LINES} rows quote a line`),
		),
});
export type RowsPart = z.infer<typeof RowsPart>;
