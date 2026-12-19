// The chat's index of the site's posts and demos (src/data/posts.json), as
// zod schemas: the site writes it from src/content (src/lib/chat-posts.ts)
// and publishes it at /chat-data/posts.json, and the /ask Worker reads it
// (worker/src/sources/posts.ts), both through these.

import { z } from "zod";

export const POST_KINDS = ["txt", "demo"] as const;
export type PostKind = (typeof POST_KINDS)[number];

/** A paragraph or so of a post's prose, as the site shows it (plain text),
 *  with its section: the heading it sits under and that heading's id on the
 *  page (absent before the first heading). The site cuts them
 *  (src/lib/chat-posts.ts). */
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
		/** As the site prints it: "txt / 007", "demo / 001". None when unlisted. */
		number: z
			.string()
			.regex(/^(txt|demo) \/ \d{3,}$/)
			.optional(),
		/** Off the site's lists, with a page of its own: an about-me post. The
		 *  chat reads it, and never lists it. */
		unlisted: z.literal(true).optional(),
		/** The post's section headings, in order. */
		headings: z.array(z.string()),
		/** The whole prose, in order, as passages (src/lib/chat-posts.ts). */
		passages: z.array(Passage),
	})
	.strict();
export type PostEntry = z.infer<typeof PostEntry>;

/** The whole index: newest first. */
export const PostsIndex = z.array(PostEntry);
