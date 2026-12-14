// Showing lines of Tristan's posts: the third tool of the posts topic
// (`partOf`). The model picks up to three lines from what writing read
// (writing.ts), each as its post's slug and the words, and each becomes a
// card (quote@2) with the post's own words and a button that opens the
// post at that line.
//
// Each quote is checked against THAT post's text (sources/posts-quote.ts
// matchQuote): one unbroken run of the author's own words (no ellipsis
// inside, at least five words), snapped out to whole sentences, returned as
// the post has them, with the section to link. A quote of someone else's
// words (a block quote in the post), of another post's words, or of words
// no post has is refused with the reason (ToolRefusal: an is_error result),
// and the model may fix it and call again: a turn that calls writing or
// quote has one more round of tools (converse.ts). The whole call is
// refused if any quote is: the cards are all or none.
//
// The posts it may quote are the ones read: those writing returned this
// turn (articles, then lines, in their order), else those the conversation
// read or quoted before (the post on screen, for "quote another line").
// The cards come in that order: the most relevant article's quote first.
// With no turn to check against (a test, the evals' re-run), any post.

import { z } from "zod";
import { defineCapability, ToolRefusal, type TurnContext } from "../core/capability";
import type { Passage, PostEntry } from "@whois/domain/posts";
import { postsIndex, postUrl } from "../sources/posts";
import type { WritingResult } from "../sources/posts-writing";
import { matchQuote } from "../sources/posts-quote";
import { POSTS_HOME } from "./posts";
import { INTRO, quoteCard, sectionOf, TXT_SLUGS } from "./writing";

/** The most quotes a call shows. */
export const MAX_QUOTES = 3;
/** The longest quote the model may send. */
export const MAX_QUOTE_TEXT = 600;

export interface Quoted {
	entry: PostEntry;
	passage: Passage;
	/** The words as the post has them, snapped to whole sentences. */
	text: string;
}

/** Slugs a JSON tool result names, in order: writing's articles and lines,
 *  a quote's quotes. */
function slugsIn(content: string): string[] {
	try {
		const data = (JSON.parse(content) as { data?: { articles?: { slug?: unknown }[]; lines?: { slug?: unknown }[]; quotes?: { slug?: unknown }[] } }).data;
		return [...(data?.articles ?? []), ...(data?.lines ?? []), ...(data?.quotes ?? [])].map((x) => x.slug).filter((s): s is string => typeof s === "string");
	} catch {
		return [];
	}
}

/** The posts a quote may come from, most relevant first: this turn's
 *  writing results (articles, then lines), then the conversation's, newest
 *  turn first. Null when there's no turn to check against. */
export function readPosts(turn: TurnContext | undefined): string[] | null {
	if (!turn) return null;
	const out: string[] = [];
	const add = (s: string) => !out.includes(s) && out.push(s);
	for (const r of turn.ran) {
		if (r.name !== "writing" || !r.ok || !r.result) continue;
		const w = r.result as WritingResult;
		for (const a of w.articles) add(a.entry.slug);
		for (const l of w.lines) add(l.entry.slug);
	}
	for (const t of [...turn.history].reverse())
		for (const round of t.rounds)
			round.calls.forEach((c, i) => {
				const res = round.results[i];
				if ((c.name === "writing" || c.name === "quote") && res && !res.error) for (const s of slugsIn(res.content)) add(s);
			});
	return out;
}

const input = z
	.object({
		quotes: z
			.array(
				z
					.object({
						post: z.enum(TXT_SLUGS).describe("The post the words are from, by slug."),
						text: z.string().min(1).max(MAX_QUOTE_TEXT).describe("The post's exact words: one unbroken run, at least five words, no ellipsis inside."),
					})
					.strict(),
			)
			.min(1)
			.max(MAX_QUOTES)
			.describe("One to three lines, the most relevant article's first."),
	})
	.strict();

export const quote = defineCapability({
	name: "quote",
	partOf: "posts",
	topic: "what he's written",
	hint: "what I've written",
	route:
		"After writing, call quote with the line that answers best, its post's slug and its exact words: the card is the quote. Then write one short line of your own with no quotation marks. A quote refused comes back with the reason: fix it and call quote again. Say only what the posts say.",
	description:
		"Shows lines from Tristan's posts as cards, after writing read them: each card is the post's own words with a link to read it there. Pass each line's post slug and its exact words (one unbroken run of at least five words, no ellipsis inside, never someone else's words the post quotes). A line that isn't the post's own words comes back as an error with the reason: fix it and call again. For another line of a post read in an earlier turn (kept abbreviated), call writing with it again first.",
	input,
	trust: "own",
	sources: [postsIndex],
	names: true,
	quotes: true,
	extraRound: true,
	run: async ({ quotes }, ctx) => {
		const index = await ctx.load(postsIndex);
		const read = readPosts(ctx.turn);
		if (read && !read.length) throw new ToolRefusal("nothing has been read to quote yet: call writing first, then quote what it returned.");
		const errors: string[] = [];
		const out: (Quoted & { rank: number })[] = [];
		quotes.forEach((q, i) => {
			const n = quotes.length > 1 ? `quote ${i + 1}: ` : "";
			const entry = index.find((e) => e.slug === q.post);
			if (!entry) return errors.push(`${n}there's no post "${q.post}".`);
			const rank = read ? read.indexOf(entry.slug) : 0;
			if (rank < 0) return errors.push(`${n}"${entry.title}" hasn't been read: call writing with it first.`);
			const m = matchQuote(entry, q.text, index);
			if (!m.ok) return errors.push(`${n}${m.reason}`);
			if (out.some((o) => o.entry === entry && o.text === m.text)) return;
			out.push({ entry, passage: m.passage, text: m.text, rank });
		});
		if (errors.length) throw new ToolRefusal(errors.join(" "));
		// The most relevant post's quotes first, each post's in its order.
		out.sort((a, b) => a.rank - b.rank || a.entry.passages.indexOf(a.passage) - b.entry.passages.indexOf(b.passage));
		return { quotes: out.map(({ entry, passage, text }) => ({ entry, passage, text })) };
	},
	toModel: (r) =>
		r
			? {
					note: "The cards under your reply show these lines, each linked to its post. Write one short line of your own with no quotation marks: don't repeat them.",
					quotes: r.quotes.map((q) => ({ slug: q.entry.slug, title: q.entry.title, section: sectionOf(q.passage), text: q.text })),
				}
			: null,
	// The lines and the posts they're from, whole: what a reply may state.
	facts: (r) =>
		r
			? [
					...r.quotes.map((q) => q.text),
					...[...new Set(r.quotes.map((q) => q.entry))].flatMap((e) => [e.title, e.number, e.date, e.description, postUrl(e), ...e.headings, ...e.passages.map((p) => p.text)]),
					INTRO,
					POSTS_HOME.href,
					POSTS_HOME.text,
				]
			: [],
	toText: (r) => (r && r.quotes.length ? r.quotes.map((q) => `In "${q.entry.title}" I wrote: "${q.text}"`).join(" ") : "I can't reach my posts right now."),
	toWidget: (r) => (r ? r.quotes.map((q) => quoteCard(q.entry, q.passage, q.text)) : null),
	suggestions: [],
	followups: () => ["posts.latest"],
});
