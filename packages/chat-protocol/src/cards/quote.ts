// kind "quote" v2: ONE line quoted from one post, the card a quote (v1, a
// few passages a card, is retired). The words, then where they're from (the
// post's title and date, a link to the passage's section); in the browser
// that link opens the post in a tray at that line (from `slug`, `anchor` and
// `text`). Its header is the post's number and the section.
//
//   ╭┄ txt / 001 · The workbench ┄┄┄┄┄┄┄┄┄┄┄┄┄┄╮
//   ┆ │ Hacked-together tools have a knack for ┆
//   ┆ │ enduring.                              ┆
//   ┆   — No honey, we have a dashboard at     ┆
//   ┆     home · Feb 2, 2026                   ┆
//   ╰┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄╯

import * as z from "zod/mini";
import { mediumDate } from "../format";
import { defineCard } from "./define";
import { Anchor, HttpsUrl, IsoDate, Slug, WidgetName } from "./schema";

export const QuoteLineData = z.object({
	name: z.optional(WidgetName),
	/** The header: the post's number and the section, "txt / 001 · Intro". */
	title: z.string().check(z.minLength(1)),
	/** The quoted words, as the post has them. */
	text: z.string().check(z.minLength(1)),
	/** Where they're from: the post's title, and its date ("2026-02-02",
	 *  said "Feb 2, 2026"). */
	post: z.string().check(z.minLength(1)),
	date: IsoDate,
	/** The post, for the tray (`/txt/<slug>/`), and the section's id. */
	slug: Slug,
	anchor: z.optional(Anchor),
	/** The passage on the site: the post at the section (a real link, for
	 *  SSH, no JS and crawlers). */
	href: HttpsUrl,
});
export type QuoteLineData = z.infer<typeof QuoteLineData>;

export const quote = defineCard({
	kind: "quote",
	v: 2,
	schema: QuoteLineData,
	// "“words” — Title, Feb 2, 2026 (https://…#section)"
	text: (d) => `“${d.text}” — ${d.post}, ${mediumDate(d.date)} (${d.href})`,
});
