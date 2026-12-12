// Reading one of Tristan's posts: what it says about a question, in its own
// words. The second tool of the posts topic (`partOf`): `posts` finds the
// posts, this reads one. It takes the post (a slug from an earlier result,
// or a few words of a title or topic) and the visitor's question, and
// returns the passages of the post that answer it (tools/posts.ts
// readPost: the search's stems and scoring, over passages, headings
// weighted), or for "what's it about?" the opening and the outline.
//
// The model reads the passages verbatim and is told to answer from them
// only, to quote short phrases exactly and not to write the link (the card
// quotes the passages and links each to its section). A reply after it is
// held to its names, numbers and dates like the posts tool's, and to its
// words: anything it puts in quotation marks must be in a passage word for
// word (`quotes`, ai/shared.ts misquoted). The template, and the fallback,
// quotes the best passage's best sentence: In "Title" I wrote: "…".

import { z } from "zod";
import { defineCapability } from "../core/capability";
import { cleanLine } from "../core/sanitize";
import { passageUrl, postsIndex, postUrl, readPost, type Passage, type ReadResult } from "../tools/posts";
import { list, quote } from "../widgets";
import { DEMO_INPUT, DEMO_QUESTION, LATEST_ABOUT_INPUT, monthYear, POSTS_HOME } from "./posts";

/** The longest post reference and question the tool takes. */
export const MAX_POST = 80;
export const MAX_QUESTION = 120;

/** What a passage before the first heading is called, as the site labels
 *  that section (src/lib/mdx/post-sections.ts introLabel). */
export const INTRO = "Intro";

const section = (p: Passage) => p.heading ?? INTRO;

/** The template sentence. */
export function readText(r: ReadResult | null): string {
	if (!r) return "I can't reach my posts right now.";
	if (!r.entry) return `I couldn't tell which post you mean. Everything I've written is at ${POSTS_HOME.text}.`;
	const first = r.passages[0];
	if (!first) return `"${r.entry.title}" has no words to quote: it's at ${POSTS_HOME.text}.`;
	if (r.mode === "unmatched") return `I don't get into that in "${r.entry.title}". It opens: "${first.sentence}"`;
	return `In "${r.entry.title}" I wrote: "${first.sentence}"`;
}

const input = z
	.object({
		post: z
			.string()
			.describe('Which post: its slug from an earlier posts or read_post result ("subhumans"), or a few words of its title or topic ("dashboard"); "" for the newest post.'),
		question: z
			.string()
			.describe('What the visitor wants to know about it, in a few plain words from the question ("is it a plugin", "how does it work"); "" for what it\'s about, or for a quote from it.'),
	})
	.strict();

export const readPostCapability = defineCapability({
	name: "read_post",
	partOf: "posts",
	topic: "what he's written",
	hint: "what I've written",
	description:
		"Reads one of Tristan's posts for what it says: \"what's it about?\", \"how does it work?\", \"is it a plugin?\", \"quote something from it\". Call it for a follow-up about a post an earlier posts result showed (pass that post's slug), or when the question names a post (\"your dashboard post\": pass a few words of it). Returns the post's title, number and date, and the passages of it that answer the question, word for word (for what it's about: its opening and its section headings). Answer only from those passages.",
	input,
	trust: "own",
	sources: [postsIndex],
	ttlSeconds: 3600,
	names: true,
	quotes: true,
	run: async ({ post, question }, ctx) =>
		readPost(await ctx.load(postsIndex), {
			post: cleanLine(post, { collapse: true }).slice(0, MAX_POST),
			question: cleanLine(question, { collapse: true }).slice(0, MAX_QUESTION),
		}),
	toModel: (r) =>
		r
			? r.entry
				? {
						note:
							r.mode === "unmatched"
								? "The post doesn't speak to the question: none of its passages do. Say so plainly, and say only what its opening and section headings below say. Don't write its url: the card links it."
								: "Answer from these passages only: they are the post's own words. Quote a short phrase exactly, in quotation marks, or put it in your own words; add no fact they don't state. Don't write the post's url: the card under your reply quotes these passages and links each one.",
						post: { slug: r.entry.slug, title: r.entry.title, kind: r.entry.kind, number: r.entry.number, date: r.entry.date, description: r.entry.description },
						mode: r.mode,
						passages: r.passages.map((q) => ({ section: section(q.passage), text: q.passage.text })),
						sections: r.outline,
					}
				: { note: "No post matched. Say you couldn't tell which post was meant; don't guess at one.", post: null }
			: null,
	// The passages whole and as quoted, the post's title, number, date,
	// description and section headings, its link: what a reply may state
	// and quote.
	facts: (r) =>
		r?.entry
			? [
					r.entry.title,
					r.entry.number,
					r.entry.date,
					r.entry.description,
					postUrl(r.entry),
					...r.entry.headings,
					INTRO,
					...r.passages.flatMap((q) => [q.passage.text, q.quote, q.sentence]),
					POSTS_HOME.href,
					POSTS_HOME.text,
				]
			: [POSTS_HOME.href, POSTS_HOME.text],
	toText: (r) => readText(r),
	toWidget: (r) => {
		if (!r) return null;
		const e = r.entry;
		if (!e || !r.passages.length)
			return list.make({ name: "posts", title: e ? e.title : "writing · no match", items: [{ label: "all my posts and demos", value: POSTS_HOME.text, href: POSTS_HOME.href }] });
		return quote.make({
			name: "posts",
			title: e.title,
			meta: `${e.number} · ${monthYear(e.date)}`,
			href: postUrl(e),
			items: r.passages.map((q) => ({ text: q.quote, cite: section(q.passage), href: passageUrl(e, q.passage) })),
		});
	},
	suggestions: [],
	templates: [{ id: "posts.read_latest", parse: (q) => (/^what['’]?s your latest post about[?.!\s]*$/i.test(q.trim()) ? LATEST_ABOUT_INPUT : null) }],
	// After reading: the latest writing, a demo.
	followups: () => ["posts.latest", { label: DEMO_QUESTION, tool: "posts", input: DEMO_INPUT }],
});
