// kind "quote" v1: a few passages quoted from one source (a post), each
// with where it's from (its section) and a link there; the source's title
// in the header and one line under it (its number and date, a link to the
// whole). The words are the point, so they wrap: the one kind whose rows
// are prose.
//
//   ╭┄ Introducing sub-human: subagents, for humans ┄╮
//   ┆ txt / 005 · Oct 2026                            ┆
//   ┆ │ sub-human doesn't add a workflow of its own.  ┆
//   ┆ │ It runs as a Claude Code hooks module …       ┆
//   ┆   — How it's built                              ┆
//   ╰┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄╯

import { z } from "zod";
import { HttpsUrl } from "../core/url";
import { frame, inner, wrap, type Row } from "./ansi";
import { defineWidget } from "./define";
import { WidgetName } from "./stat";

/** The most quotes a card carries. */
export const MAX_QUOTES = 5;

export const QuoteItem = z.object({
	/** The quoted words, as written (an ellipsis where they were cut). */
	text: z.string().min(1),
	/** Where they're from: the section's heading ("How it's built"). */
	cite: z.string().min(1).optional(),
	/** That place: the post at the section's anchor. */
	href: HttpsUrl.optional(),
});

export const QuoteData = z.object({
	name: WidgetName.optional(),
	/** The source's title: the post's. */
	title: z.string().min(1),
	/** One line under the title: "txt / 005 · Oct 2026". */
	meta: z.string().min(1).optional(),
	/** The whole source, linked from `meta`. */
	href: HttpsUrl.optional(),
	items: z.array(QuoteItem).min(1).max(MAX_QUOTES),
});
export type QuoteData = z.infer<typeof QuoteData>;

export const quote = defineWidget({
	kind: "quote",
	v: 1,
	schema: QuoteData,
	// "Title (txt / 005 · Oct 2026): “words” (How it's built); “more” (Intro)"
	text: (d) => `${d.title}${d.meta ? ` (${d.meta})` : ""}: ${d.items.map((i) => `“${i.text}”${i.cite ? ` (${i.cite})` : ""}`).join("; ")}`,
	ansi: (d, ctx) => {
		const room = inner(ctx);
		const bar = ctx.unicode ? "│ " : "| ";
		const dash = ctx.unicode ? "— " : "- ";
		const rows: Row[] = [];
		if (d.meta) rows.push([{ text: d.meta, tone: d.href ? "link" : "dim", href: d.href }]);
		d.items.forEach((it, i) => {
			if (i > 0 || d.meta) rows.push([]);
			for (const line of wrap(it.text, Math.max(1, room - bar.length))) rows.push([{ text: bar, tone: "dim" }, { text: line }]);
			if (it.cite) rows.push([{ text: `  ${dash}` }, { text: it.cite, tone: it.href ? "link" : "dim", href: it.href }]);
		});
		return frame(d.title, rows, ctx);
	},
});

// kind "quote" v2: ONE line quoted from one post, the card a quote. The
// words, then where they're from (the post's title and date, a link to the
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
	ansi: (d, ctx) => {
		const room = inner(ctx);
		const bar = ctx.unicode ? "│ " : "| ";
		const dash = ctx.unicode ? "— " : "- ";
		const rows: Row[] = [];
		for (const line of wrap(d.text, Math.max(1, room - bar.length))) rows.push([{ text: bar, tone: "dim" }, { text: line }]);
		const from = wrap(`${d.post} · ${d.date}`, Math.max(1, room - 2 - dash.length));
		from.forEach((line, i) => rows.push([{ text: i ? `  ${" ".repeat(dash.length)}` : `  ${dash}` }, { text: line, tone: "link", href: d.href }]));
		return frame(d.title, rows, ctx);
	},
});
