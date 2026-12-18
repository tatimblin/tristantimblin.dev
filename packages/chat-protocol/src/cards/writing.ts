// kind "writing" v1: what Tristan has written, as one to five rows, the
// one card for his posts (it replaces list@1 for posts and quote@2 for
// lines). Each row is a post's month (or a `lead` said in its place, a
// read count) and its title, a link to it, on a
// grid so the titles line up; a row may carry one line of the post, its
// own words, with the sentence after it (lighter) so the line reads in
// place. In the browser a row with a slug opens the post in a tray, at the
// line when it has one (from `slug`, `anchor` and `line`).
//
//   ╭┄ writing · cars ┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄╮
//   ┆ Nov 2023  Connected Vehicles as a Health Device       ┆
//   ┆           │ That logger saw speed, distance and hard  ┆
//   ┆           │ braking. The car I work on sees far more… ┆
//   ┆ May 2023  No Honey, We Have a Dashboard at Home       ┆
//   ╰┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄╯

import * as z from "zod/mini";
import { monthYear } from "../format";
import { defineCard } from "./define";
import { Anchor, HttpsUrl, IsoDate, Slug, WidgetName } from "./schema";

/** The most rows the card shows. */
export const MAX_WRITING_ROWS = 5;

export const WritingRow = z.object({
	/** The post's title, and its date ("2026-02-02", said "Feb 2026"). */
	title: z.string().check(z.minLength(1)),
	date: IsoDate,
	/** Said in the month's place when set: "142 reads" (the readers tool's
	 *  most-read posts). */
	lead: z.optional(z.string().check(z.minLength(1))),
	/** The post on the site, at the line's section when there is a line. */
	href: HttpsUrl,
	/** A post (/txt/<slug>/) to open in the tray, and the line's section. */
	slug: z.optional(Slug),
	anchor: z.optional(Anchor),
	/** One line of the post, as the post has it, and the sentence after it. */
	line: z.optional(z.string().check(z.minLength(1))),
	next: z.optional(z.string().check(z.minLength(1))),
});
export type WritingRow = z.infer<typeof WritingRow>;

export const WritingData = z.object({
	name: z.optional(WidgetName),
	/** The header: "writing · latest", "writing · cars". */
	title: z.string().check(z.minLength(1)),
	rows: z.array(WritingRow).check(z.minLength(1), z.maxLength(MAX_WRITING_ROWS)),
});
export type WritingData = z.infer<typeof WritingData>;

export const writing = defineCard({
	kind: "writing",
	v: 1,
	schema: WritingData,
	// "writing · cars: Connected Vehicles… (Nov 2023): “That logger saw…” (https://…); No Honey… (May 2023, https://…)"
	text: (d) =>
		`${d.title}: ${d.rows.map((r) => (r.line ? `${r.title} (${r.lead ?? monthYear(r.date)}): “${r.line}” (${r.href})` : `${r.title} (${r.lead ?? monthYear(r.date)}, ${r.href})`)).join("; ")}`,
});
