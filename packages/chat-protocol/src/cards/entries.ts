// kind "entries" v1: things Tristan has written or written about, one to
// eight rows, the card any list of his own records draws in: his posts and
// demos (the posts, writing, quote and readers tools), places he's eaten
// and what he thought (the cursive tool), and later whatever Cursive
// carries next (a hotel, a book).
//
// A row is a short `lead` in a fixed column on the left (a score "9/10",
// a month "Nov 2023" with its `date`, a read count "30 reads"), its title
// beside it, a link when it has one, a dim `meta` line under the title
// ("Basque · Tolosa"), and optionally one line of his own words in italics
// with the sentence after it lighter. A row with a slug opens his post in
// the tray, at the line when it has one.
//
//   ╭┄ eating · madrid ┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄╮
//   ┆ 10/10  Quispe                                        ┆
//   ┆        Peruvian · Madrid                             ┆
//   ┆        │ Really impressive menu and good cocktails.  ┆
//   ┆ 9/10   Makáá                                         ┆
//   ┆ 4/10   Restaurante Her                               ┆
//   ╰┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄╯

import * as z from "zod/mini";
import { defineCard } from "./define";
import { Anchor, HttpsUrl, IsoDate, Slug, WidgetName } from "./schema";

/** The most rows the card shows. */
export const MAX_ENTRIES = 8;

export const EntryRow = z.object({
	/** What it is: a place's name, a post's title. */
	title: z.string().check(z.minLength(1)),
	/** Its link: the place's own site or its map, the post on the site. */
	href: z.optional(HttpsUrl),
	/** The left column, a few characters: "9/10", "Nov 2023", "1,234 reads". */
	lead: z.optional(z.string().check(z.minLength(1), z.maxLength(16))),
	/** The day `lead` says, when it says one ("2023-11-14"). */
	date: z.optional(IsoDate),
	/** A dim line under the title: "Peruvian · Madrid". */
	meta: z.optional(z.string().check(z.minLength(1), z.maxLength(80))),
	/** One line of his own words about it, and the sentence after it. */
	line: z.optional(z.string().check(z.minLength(1))),
	next: z.optional(z.string().check(z.minLength(1))),
	/** A post (/txt/<slug>/) to open in the tray, and the line's section. */
	slug: z.optional(Slug),
	anchor: z.optional(Anchor),
});
export type EntryRow = z.infer<typeof EntryRow>;

export const EntriesData = z.object({
	name: z.optional(WidgetName),
	/** The header: "eating · madrid", "writing · cars". */
	title: z.string().check(z.minLength(1)),
	rows: z.array(EntryRow).check(z.minLength(1), z.maxLength(MAX_ENTRIES)),
	/** A line under the rows: "3 of 12 places". */
	caption: z.optional(z.string().check(z.minLength(1))),
});
export type EntriesData = z.infer<typeof EntriesData>;

/** "Quispe (10/10, Peruvian · Madrid): “Really impressive menu…” (https://…)" */
export const entryText = (r: EntryRow) => {
	const about = [r.lead, r.meta].filter(Boolean).join(", ");
	const head = `${r.title}${about ? ` (${about})` : ""}`;
	const tail = [r.line && `“${r.line}”`, r.href && `(${r.href})`].filter(Boolean).join(" ");
	return tail ? `${head}: ${tail}` : head;
};

export const entries = defineCard({
	kind: "entries",
	v: 1,
	schema: EntriesData,
	// "eating · madrid: Quispe (10/10, Peruvian · Madrid): “…” (https://…); Makáá (9/10, Madrid)"
	text: (d) => `${d.title}: ${d.rows.map(entryText).join("; ")}${d.caption ? `. ${d.caption}` : ""}`,
});
