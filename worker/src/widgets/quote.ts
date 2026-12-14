// kind "quote" v2: ONE line quoted from one post, the card a quote (v1, a
// few passages a card, is retired). The words, then where they're from (the post's title and date, a link to the
// passage's section), and in the browser a button that opens the post in
// a tray at that line (the page's `read` action, from `slug`, `anchor` and
// `text`). Its header is the post's number and the section.
//
//   ╭┄ txt / 001 · The workbench ┄┄┄┄┄┄┄┄┄┄┄┄┄┄╮
//   ┆ │ Hacked-together tools have a knack for ┆
//   ┆ │ enduring.                              ┆
//   ┆   — No honey, we have a dashboard at     ┆
//   ┆     home · Feb 2, 2026                   ┆
//   ╰┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄╯

import { z } from "zod";
import { HttpsUrl } from "../core/url";
import { defineWidget } from "./define";
import { WidgetName } from "./stat";

/** A post's slug, as the site's urls carry it. */
export const Slug = z.string().regex(/^[a-z0-9-]+$/);
/** A heading's id on the page. */
export const Anchor = z.string().regex(/^[\p{L}\p{N}_-]+$/u);

export const QuoteLineData = z.object({
	name: WidgetName.optional(),
	/** The header: the post's number and the section, "txt / 001 · Intro". */
	title: z.string().min(1),
	/** The quoted words, as the post has them. */
	text: z.string().min(1),
	/** Where they're from: the post's title, and its date as said
	 *  ("Feb 2, 2026"). */
	post: z.string().min(1),
	date: z.string().min(1),
	/** The post, for the tray (`/txt/<slug>/`), and the section's id. */
	slug: Slug,
	anchor: Anchor.optional(),
	/** The passage on the site: the post at the section (a real link, for
	 *  SSH, no JS and crawlers). */
	href: HttpsUrl,
});
export type QuoteLineData = z.infer<typeof QuoteLineData>;

export const quoteLine = defineWidget({
	kind: "quote",
	v: 2,
	schema: QuoteLineData,
	// "“words” — Title, Feb 2, 2026 (https://…#section)"
	text: (d) => `“${d.text}” — ${d.post}, ${d.date} (${d.href})`,
});
