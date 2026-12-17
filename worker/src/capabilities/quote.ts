// Showing Tristan's posts as one card (writing@1): the third tool of the
// posts topic (`partOf`). The model picks up to five posts, each by slug,
// each with or without a line of it, and they become one card: a row a
// post, its title and month, and the line (with the sentence after it)
// when it has one, with a link that opens the post at that line. A row with
// no line is just the post: "what's your oldest post?", or posts named from
// the contents list in the system prompt.
//
// Each line is checked against THAT post's text (sources/posts-quote.ts
// matchQuote): one unbroken run of the author's own words (no ellipsis
// inside, at least five words), snapped out to whole sentences, returned as
// the post has them, with the section to link. A quote of someone else's
// words (a block quote in the post), of another post's words, or of words
// no post has is refused with the reason (ToolRefusal: an is_error result),
// and the model may fix it and call again: a turn that calls writing or
// quote has one more round of tools (converse.ts). The whole call is
// refused if any row is: the card is all or none.
//
// The posts it may quote a line of are the ones read: those writing
// returned this turn (articles, then lines, in their order), else those the
// conversation read or quoted before (the post on screen, for "quote
// another line"). Rows come in that order, the most relevant article's
// first; rows of posts not read keep the model's order, after them. With no
// turn to check against (a test, the evals' re-run), any post.

import { z } from "zod";
import { defineCapability, ToolRefusal, type TurnContext } from "../core/capability";
import type { Passage, PostEntry } from "@whois/domain/posts";
import { longDate } from "@whois/chat-protocol/format";
import { postsIndex, postUrl } from "../sources/posts";
import type { WritingResult } from "../sources/posts-search";
import { matchQuote } from "../sources/posts-quote";
import { POSTS_HOME, postRow } from "./posts";
import { writing as writingCard } from "@whois/chat-protocol/cards";
import { INTRO, sectionOf, TXT_SLUGS } from "./writing";

/** The most rows a call shows. */
export const MAX_QUOTES = 5;
/** The longest quote the model may send. */
const MAX_QUOTE_TEXT = 600;

export interface Quoted {
	entry: PostEntry;
	/** A line of the post, when the row has one: its passage, the words as
	 *  the post has them (snapped to whole sentences) and the sentence after. */
	line?: { passage: Passage; text: string; next?: string };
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
						text: z
							.string()
							.max(MAX_QUOTE_TEXT)
							.describe('A line of the post: its exact words, one unbroken run, at least five words, no ellipsis inside; "" for the post without a line.'),
					})
					.strict(),
			)
			.min(1)
			.max(MAX_QUOTES)
			.describe("One to five posts, the most relevant first, each with a line or without."),
	})
	.strict();

export const quote = defineCapability({
	name: "quote",
	partOf: "posts",
	topic: "what he's written",
	hint: "what I've written",
	description:
		"Shows up to five of Tristan's posts as one card, each a row with the post's title, month and a link, and optionally a line of it (its own words, with the sentence after). Pass each post's slug, and for a line, its exact words (one unbroken run of at least five words, no ellipsis inside, never someone else's words the post quotes), only from a post writing read. A post without a line needs no reading: use it for posts named from the contents list (\"your oldest post\", \"what did you write in 2023?\"). A line that isn't the post's own words comes back as an error with the reason: fix it and call again. Then write one short line of your own, with no quotation marks: the card is the quote. For another line of a post read in an earlier turn (kept abbreviated), call writing with it again first.",
	input,
	trust: "own",
	sources: [postsIndex],
	names: true,
	quotes: true,
	extraRound: true,
	run: async ({ quotes }, ctx) => {
		const index = await ctx.load(postsIndex);
		const read = readPosts(ctx.turn);
		if (read && !read.length && quotes.some((q) => q.text)) throw new ToolRefusal("nothing has been read to quote yet: call writing first, then quote what it returned.");
		const errors: string[] = [];
		const out: (Quoted & { rank: number })[] = [];
		quotes.forEach((q, i) => {
			const n = quotes.length > 1 ? `post ${i + 1}: ` : "";
			const entry = index.find((e) => e.slug === q.post);
			if (!entry) return errors.push(`${n}there's no post "${q.post}".`);
			const at = read ? read.indexOf(entry.slug) : 0;
			const rank = at < 0 ? Infinity : at;
			if (!q.text) return out.some((o) => o.entry === entry && !o.line) || out.push({ entry, rank });
			if (at < 0) return errors.push(`${n}"${entry.title}" hasn't been read: call writing with it first.`);
			const m = matchQuote(entry, q.text, index);
			if (!m.ok) return errors.push(`${n}${m.reason}`);
			if (out.some((o) => o.entry === entry && o.line?.text === m.text)) return;
			out.push({ entry, line: { passage: m.passage, text: m.text, ...(m.next ? { next: m.next } : {}) }, rank });
		});
		if (errors.length) throw new ToolRefusal(errors.join(" "));
		// The most relevant post's rows first, each post's lines in its order;
		// posts not read keep the order they came in, after them.
		const pos = (o: Quoted) => (o.line ? o.entry.passages.indexOf(o.line.passage) : -1);
		out.sort((a, b) => (a.rank === b.rank ? (a.entry === b.entry ? pos(a) - pos(b) : 0) : a.rank - b.rank));
		return { quotes: out.map(({ entry, line }) => ({ entry, ...(line ? { line } : {}) })) };
	},
	toModel: (r) =>
		r
			? {
					note: "The card under your reply shows these posts, each linked, with its line. Write one short line of your own with no quotation marks: don't repeat them.",
					quotes: r.quotes.map((q) => ({
						slug: q.entry.slug,
						title: q.entry.title,
						date: q.entry.date,
						...(q.line ? { section: sectionOf(q.line.passage), text: q.line.text } : {}),
					})),
				}
			: null,
	// The lines and the posts they're from, whole: what a reply may state.
	facts: (r) =>
		r
			? [
					...r.quotes.flatMap((q) => (q.line ? [q.line.text, ...(q.line.next ? [q.line.next] : [])] : [])),
					...[...new Set(r.quotes.map((q) => q.entry))].flatMap((e) => [e.title, e.number, e.date, e.description, postUrl(e), ...e.headings, ...e.passages.map((p) => p.text)]),
					INTRO,
					POSTS_HOME.href,
					POSTS_HOME.text,
				]
			: [],
	toText: (r) =>
		r && r.quotes.length
			? r.quotes.map((q) => (q.line ? `In "${q.entry.title}" I wrote: "${q.line.text}"` : `"${q.entry.title}" (${longDate(q.entry.date)}).`)).join(" ")
			: "I can't reach my posts right now.",
	toWidget: (r) => (r && r.quotes.length ? writingCard.make({ name: "posts", title: "writing", rows: r.quotes.map((q) => postRow(q.entry, q.line)) }) : null),
	suggestions: [],
	followups: () => ["posts.latest"],
});
