// The posts capability's data: the site's posts and demos as one small index
// (src/data/posts.json, written from src/content by src/lib/chat-posts.ts and
// published at /chat-data/posts.json): its schema, the tokens every search
// over it shares, its links, and the contents list the system prompt
// carries of every post (contentsList).
//
// Read by deterministic code beside this file, no embeddings and no model:
// posts-search.ts ranks the posts and their passages, posts-writing.ts is
// the writing tool's reading (capabilities/writing.ts), and posts-quote.ts
// checks a quote against a post's own words (capabilities/quote.ts).

import { z } from "zod";
import { defineDataset } from "../core/source";

/** The site the index's site-relative urls are on. Links in the chat always
 *  point at production, like the profile's (a local build's posts are the
 *  same posts). */
export const SITE_ORIGIN = "https://tristantimblin.dev";

export const POST_KINDS = ["txt", "demo"] as const;
export type PostKind = (typeof POST_KINDS)[number];

/** A paragraph or so of a post's prose, as the site shows it (plain text),
 *  with its section: the heading it sits under and that heading's id on the
 *  page (absent before the first heading). src/lib/chat-posts.ts cuts them. */
export const Passage = z
	.object({
		heading: z.string().min(1).optional(),
		anchor: z
			.string()
			.regex(/^[\p{L}\p{N}_-]+$/u)
			.optional(),
		text: z.string().min(1),
		/** Someone else's words, quoted in the post (a block quote): never
		 *  Tristan's to be quoted as his. */
		quoted: z.literal(true).optional(),
		/** Their attribution, as the post gives it ("Brace Sproul / LangChain"). */
		by: z.string().min(1).optional(),
	})
	.strict();
export type Passage = z.infer<typeof Passage>;

/** One entry of the index, as the site publishes it. */
export const PostEntry = z
	.object({
		kind: z.enum(POST_KINDS),
		slug: z.string().regex(/^[a-z0-9-]+$/),
		title: z.string().min(1),
		/** A txt's excerpt, a demo's description: one line the site wrote. */
		description: z.string(),
		/** "YYYY-MM-DD". */
		date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
		tags: z.array(z.string()),
		/** Site-relative, "/txt/<slug>/" or "/demo/<slug>/". */
		url: z.string().regex(/^\/(txt|demo)\/[a-z0-9-]+\/$/),
		/** As the site prints it: "txt / 007", "demo / 001". */
		number: z.string().regex(/^(txt|demo) \/ \d{3,}$/),
		/** The post's section headings, in order. */
		headings: z.array(z.string()),
		/** The whole prose, in order, as passages (src/lib/chat-posts.ts). */
		passages: z.array(Passage),
	})
	.strict();
export type PostEntry = z.infer<typeof PostEntry>;

/** The whole index: newest first. */
export const PostsIndex = z.array(PostEntry);

export const postsIndex = defineDataset<PostEntry[]>({
	name: "posts.json",
	// The site republishes it with every build; an hour is plenty.
	ttlSeconds: 3600,
	parse: (text) => PostsIndex.parse(JSON.parse(text)),
});

// TOKENS ---------------------------------------------------------------------

/** Words that carry no topic: grammar, and the words a question about posts
 *  uses for posts themselves ("what have you written about…"). */
export const STOP = new Set(
	(
		"a an the and or but of to in on for with about at by from as into over is are was were be been being it its this that these those " +
		"i me my mine you your yours he him his she her we us our they them their what which who whom how when where why do does did done " +
		"have has had any some anything something everything all more most other else ever just only also very really much many there here " +
		"can could would should will shall may might must not no yes so if then than too tell show give find list share recent recently " +
		"latest newest last new old one ones thing things stuff tristan tristan's " +
		"post posts wrote write writes written writing writings article articles blog blogs essay essays piece pieces story stories " +
		"txt read reading page pages site"
	).split(" "),
);

/** Words that ask for a demo, not a written post. */
export const DEMO_WORDS = new Set(["demo", "demos", "experiment", "experiments", "interactive", "playable"]);

/** A word folded to its stem, roughly: plurals and the commonest endings,
 *  so "dashboards" finds "dashboard" and "testing" finds "tests". Applied to
 *  the query and the index alike, so it only needs to agree with itself. */
export function stem(word: string): string {
	let w = word.toLowerCase();
	if (w.length > 4 && w.endsWith("ies")) w = `${w.slice(0, -3)}y`;
	else if (w.length > 4 && /(?:ss|x|z|ch|sh)es$/.test(w)) w = w.slice(0, -2);
	else if (w.length > 3 && w.endsWith("s") && !/(?:ss|us|is)$/.test(w)) w = w.slice(0, -1);
	if (w.length > 5 && w.endsWith("ing")) w = w.slice(0, -3);
	else if (w.length > 4 && w.endsWith("ed")) w = w.slice(0, -2);
	// "running" → "runn" → "run"; "tested" → "test".
	if (w.length > 3 && /([b-df-hj-np-tv-z])\1$/.test(w) && !/(?:ss|ll|ff|zz)$/.test(w)) w = w.slice(0, -1);
	return w;
}

/** A text's words: lowercase letters and digits, apostrophes dropped. */
export const words = (text: string): string[] =>
	text
		.toLowerCase()
		.replace(/['’]/g, "")
		.split(/[^\p{L}\p{N}]+/u)
		.filter(Boolean);

/** The stems a query searches for: its words less the stop words, each
 *  once, in order. */
export function queryTerms(query: string): string[] {
	const out: string[] = [];
	for (const w of words(query)) {
		if (STOP.has(w) || DEMO_WORDS.has(w) || w.length < 2) continue;
		const s = stem(w);
		if (!out.includes(s)) out.push(s);
	}
	return out;
}

/** An entry's absolute link. */
export const postUrl = (e: Pick<PostEntry, "url">) => new URL(e.url, SITE_ORIGIN).toString();

/** A passage's absolute link: the post, at its section when it has one. */
export const passageUrl = (e: Pick<PostEntry, "url">, p: Pick<Passage, "anchor">) => `${postUrl(e)}${p.anchor ? `#${p.anchor}` : ""}`;

/** Newest first, by date. */
export const newestFirst = (a: PostEntry, b: PostEntry) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0);

// CONTENTS -------------------------------------------------------------------

/** The contents list the system prompt carries: one line per post or
 *  demo, newest first: slug, kind and number, date, title, its one line,
 *  its sections. Deterministic (the index's order and its own strings), so
 *  the cached prefix holds until the index changes. */
export function contentsList(index: PostEntry[]): string {
	return [...index]
		.sort((a, b) => newestFirst(a, b) || (a.slug < b.slug ? -1 : 1))
		.map((e) => {
			const sections = e.headings.length ? ` | sections: ${e.headings.join("; ")}` : "";
			return `- ${e.slug} | ${e.number} | ${e.date} | ${e.title} | ${e.description}${sections}`;
		})
		.join("\n");
}
