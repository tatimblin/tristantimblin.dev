// What Tristan has written and made: his posts (/txt) and demos (/demo),
// searched in the index the site publishes (src/data/posts.json, the
// `postsIndex` dataset in src/sources/posts.ts). A topic finds the posts that
// are about it, best first; no topic finds the newest. A topic nothing
// matches finds nothing, and the answer says so: never a near miss.
//
// The model asks it through the verbs (core/capability.ts), as the source
// posts: list for the newest, of either kind or both, and find for a topic.
//
// What a post says here is what the index carries for a search: its title,
// number, date, one-line description, and the passage the search matched
// best, word for word. The model is told to say no more than those
// (toModel's `note`), and to read posts with writing (writing.ts) for
// more. A reply after this tool is held to its names (`names`: titles,
// links) as well as its numbers and dates, like writing's, and to its
// words in quotation marks (`quotes`).

import { z } from "zod";
import { defineCapability, things } from "../core/capability";
import { listOf, longDate } from "@whois/chat-protocol/format";
import { cleanLine } from "@whois/chat-protocol/sanitize";
import type { Passage, PostEntry, PostKind } from "@whois/domain/posts";
import { passageUrl, postsIndex, postUrl, queryTerms, stem, SITE_ORIGIN, words } from "../sources/posts";
import { searchPosts, type Hit, type SearchResult } from "../sources/posts-search";
import { writing } from "@whois/chat-protocol/cards";
import type { WritingRow } from "@whois/chat-protocol/cards/writing";

/** The longest query the tool searches with. */
const MAX_QUERY = 80;

const POST_LIMITS = [1, 2, 3, 4, 5] as const;

/** list's sorts, by the kind each lists. */
const KIND_SORTS = { any: "newest", txt: "newest_posts", demo: "newest_demos" } as const;

/** "show me a demo": the newest one. */
export const DEMO_QUESTION = "show me a demo";
export const DEMO_INPUT = { kind: "demo" as const, sort: "newest" as const, limit: 1 as const };

/** "what's your latest post about?": writing on the newest post (no
 *  question, no posts), for free (writing.ts's template), offered after
 *  the latest. */
const LATEST_ABOUT = "what's your latest post about?";
export const LATEST_ABOUT_INPUT = { question: "", posts: [] as string[] };

/** The whole list of posts, on the site. */
export const POSTS_HOME = { href: `${SITE_ORIGIN}/txt/`, text: "tristantimblin.dev/txt" };

interface PostsResult extends SearchResult {
	/** The query's words that found something: words of Tristan's own posts,
	 *  never the visitor's others, so the template and the card can say them. */
	about: string;
}

/** A hit as the model reads it: no url (the card links each post), its
 *  slug (for writing), and the passage the search matched best, whole,
 *  with its section, or else the sentence. */
const forModel = (h: Hit) => ({
	slug: h.entry.slug,
	title: h.entry.title,
	kind: h.entry.kind,
	number: h.entry.number,
	date: h.entry.date,
	description: h.entry.description,
	tags: h.entry.tags,
	...(h.passage ? { passage: { section: h.passage.heading ?? "Intro", text: h.passage.text } } : {}),
});

/** A post as a row of the writing card: its title, month and link, and
 *  with `at`, a line of one passage (and the sentence after it), linked to
 *  that section. */
export const postRow = (e: PostEntry, at?: { passage: Passage; text: string; next?: string }): WritingRow => ({
	title: e.title,
	date: e.date,
	href: at ? passageUrl(e, at.passage) : postUrl(e),
	...(e.kind === "txt" ? { slug: e.slug } : {}),
	...(at?.passage.anchor ? { anchor: at.passage.anchor } : {}),
	...(at ? { line: at.text, ...(at.next ? { next: at.next } : {}) } : {}),
});

/** What a post is called in a sentence: "Title" (February 2, 2026). */
const said = (h: Hit) => `"${h.entry.title}" (${longDate(h.entry.date)})`;


/** "posts", "demos", or "posts and demos". */
const noun = (kind: "any" | PostKind) => (kind === "txt" ? "posts" : kind === "demo" ? "demos" : "posts and demos");

/** "two posts", "one demo", "three things". */
function counted(n: number, kind: "any" | PostKind): string {
	if (kind === "any") return things(n);
	const word = things(n).split(" ")[0];
	return `${word} ${kind === "txt" ? "post" : "demo"}${n === 1 ? "" : "s"}`;
}

/** The query's words whose stems the hits matched, as typed (lowercase),
 *  each once: "dashboards", "agent testing". Empty when none did. */
function matchedWords(query: string, r: SearchResult): string {
	if (!r.hits.length) return "";
	const fields = r.hits.map((h) => new Set(words([h.entry.title, h.entry.description, h.entry.tags.join(" "), h.entry.headings.join(" "), ...h.entry.passages.map((p) => p.text)].join(" ")).map(stem)));
	const out: string[] = [];
	for (const w of words(query)) {
		const s = stem(w);
		if (r.terms.includes(s) && fields.some((f) => f.has(s)) && !out.includes(w)) out.push(w);
	}
	return out.join(" ");
}

/** The template sentence. */
export function postsText(r: PostsResult | null): string {
	if (!r) return "I can't reach my posts right now.";
	const n = r.hits.length;
	if (!n) {
		if (r.terms.length) return `Nothing I've written is about that yet. Everything I have is at ${POSTS_HOME.text}.`;
		return `I haven't put up any ${noun(r.kind)} yet.`;
	}
	const items = listOf(r.hits.map(said));
	if (r.terms.length && r.sort === "relevance")
		return `I've written ${counted(n, r.kind)}${r.about ? ` about ${r.about}` : ""}: ${items}.`;
	if (n === 1) return `My latest ${r.kind === "demo" ? "demo" : r.kind === "txt" ? "post" : "piece"}${r.terms.length && r.about ? ` about ${r.about}` : ""} is ${items}.`;
	return `My latest ${noun(r.kind)}${r.terms.length && r.about ? ` about ${r.about}` : ""} are ${items}.`;
}

/** The card's title: "writing · dashboards", "demos · latest". */
function cardTitle(r: PostsResult): string {
	const what = r.kind === "demo" ? "demos" : "writing";
	if (r.terms.length && r.about) return `${what} · ${r.about}`;
	return `${what} · latest`;
}

/** A follow-up for one of a post's tags: "what have you written about developer tools?" */
export const tagQuestion = (tag: string) => `what have you written about ${tag.replace(/-/g, " ")}?`;

/** The topic a tag question names: "what have you written about developer
 *  tools" → "developer tools". Short words only: a topic, not a sentence. */
export function parseTagQuestion(q: string): string | null {
	const m = /^what have you written about ([a-z0-9][a-z0-9 -]{1,38}[a-z0-9])[?.!\s]*$/i.exec(q.trim());
	if (!m || m[1]!.split(/\s+/).length > 4) return null;
	return m[1]!.toLowerCase();
}

const input = z
	.object({
		query: z
			.string()
			.default("")
			.describe('The topic, in a few plain words from the question ("dashboards", "agent testing", "woodworking"); "" for the newest, with no topic.'),
		kind: z.enum(["any", "txt", "demo"]).default("any").describe('"txt" for written posts only, "demo" for the interactive demos only, "any" for both.'),
		sort: z
			.enum(["relevance", "newest"])
			.default("relevance")
			.describe('"relevance" for a topic, best match first; "newest" for the latest or most recent ones (with or without a topic).'),
		limit: z.literal(POST_LIMITS).default(3).describe("How many to show: 3 unless the question asks for one (\"your latest post\") or more."),
	})
	.strict();

export const posts = defineCapability({
	name: "posts",
	topic: "what he's written",
	hint: "what I've written and the demos I've made",
	tree: { name: "writing", emoji: "✍️", brief: "posts, essays, most read" },
	description: "Tristan's own posts (written pieces at /txt) and demos (interactive experiments at /demo) on his site: the newest, or the ones about a topic, one card a list.",
	input,
	source: "posts",
	tool: false,
	verbs: {
		list: {
			answers: "his newest posts and demos, 1 to 5 (3 unless the question asks for one: \"your latest post\"): newest for both, newest_posts for written pieces, newest_demos for the interactive demos",
			example: "what have you written lately?",
			takes: { sort: Object.values(KIND_SORTS) },
			in: ({ sort, limit }) => ({
				kind: (Object.keys(KIND_SORTS) as (keyof typeof KIND_SORTS)[]).find((k) => KIND_SORTS[k] === sort)!,
				sort: "newest" as const,
				limit: Math.min(limit ?? 3, 5) as (typeof POST_LIMITS)[number],
			}),
			out: (q) => (q.query ? null : { sort: KIND_SORTS[q.kind], limit: q.limit }),
		},
		find: {
			answers: "which of his posts and demos are about a topic, listed best match first, each with the passage that matched; no match means he hasn't written about it. For what he said or thinks about it, call writing instead",
			example: "have you written about dashboards?",
			in: ({ query }) => ({ query }),
			out: (q) => (q.query ? { query: q.query } : null),
		},
	},
	trust: "own",
	sources: [postsIndex],
	// A reply after it may name only the posts it returned, and quote only
	// their words.
	names: true,
	quotes: true,
	run: async ({ query, kind, sort, limit }, ctx) => {
		const q = cleanLine(query, { collapse: true }).slice(0, MAX_QUERY);
		const r = searchPosts(await ctx.load(postsIndex), { query: q, kind, sort, limit });
		return { ...r, about: matchedWords(q, r) };
	},
	toModel: (r) =>
		r
			? {
					note: "Say nothing about a post beyond its title, number, date, description and passage below; quote a short phrase of a passage exactly, in quotation marks, or put it in your own words. Don't write a post's url: the card under your reply links each one. For more of what a post says, call writing with its slug in posts. An empty posts list means nothing Tristan has written matches: say that, without suggesting other posts.",
					kind: r.kind,
					sort: r.sort,
					searched_for: r.terms,
					published: r.total,
					posts: r.hits.map(forModel),
				}
			: null,
	// Titles, numbers, dates and links, the descriptions and passages the
	// model may quote, the tags, and how many: what a reply may state.
	facts: (r) =>
		r
			? [
					...r.hits.flatMap((h) => {
						const url = postUrl(h.entry);
						return [
							h.entry.title,
							...(h.entry.number ? [h.entry.number] : []),
							h.entry.date,
							url,
							url.replace(/^https:\/\//, ""),
							h.entry.description,
							...(h.passage ? [h.passage.text, ...(h.passage.heading ? [h.passage.heading] : [])] : []),
							...h.entry.tags.map((t) => t.replace(/-/g, " ")),
						];
					}),
					r.hits.length,
					r.total,
					POSTS_HOME.href,
					POSTS_HOME.text,
					...(r.about ? [r.about] : []),
				]
			: [],
	toText: (r) => postsText(r),
	// The posts as the writing card, a row each; none found is said in words,
	// with where everything is.
	toWidget: (r) => (r && r.hits.length ? writing.make({ name: "posts", title: cardTitle(r), rows: r.hits.map((h) => postRow(h.entry)) }) : null),
	suggestions: [{ id: "posts.latest", label: "what have you written lately?", input: { sort: "newest", limit: 3 } }],
	// Free like a suggestion, offered as follow-ups: "show me a demo" (the
	// newest), and "what have you written about developer tools?" for a
	// topic of a few short words.
	templates: [
		{ id: "posts.demo", parse: (q) => (/^show me a demo[?.!\s]*$/i.test(q.trim()) ? DEMO_INPUT : null) },
		{ id: "posts.about", parse: (q) => ((t) => (t ? { query: t } : null))(parseTagQuestion(q)) },
	],
	// After posts: one of the top post's tags the question didn't ask about,
	// then the latest and a demo. After a demo: the latest writing, then the
	// lifetime miles.
	followups: ({ kind, query }, r) => {
		const asked = new Set(queryTerms(query));
		const tag = r?.hits[0]?.entry.tags.find((t) => !queryTerms(t.replace(/-/g, " ")).every((s) => asked.has(s)) && parseTagQuestion(tagQuestion(t)));
		const byTag = tag ? [{ label: tagQuestion(tag), input: { query: parseTagQuestion(tagQuestion(tag))! } }] : [];
		if (kind === "demo" || r?.kind === "demo") return ["posts.latest", ...byTag, "rides.lifetime"];
		// The newest post shown: what it's about, read for free.
		const latest = r && !r.terms.length && r.hits[0]?.entry.kind === "txt" ? [{ label: LATEST_ABOUT, tool: "writing", input: LATEST_ABOUT_INPUT }] : [];
		return [...latest, ...byTag, "posts.latest", { label: DEMO_QUESTION, input: DEMO_INPUT }];
	},
});
