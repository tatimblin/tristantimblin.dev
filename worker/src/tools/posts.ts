// The posts capability's data: the site's posts and demos as one small index
// (src/data/posts.json, written from src/content by src/lib/chat-posts.ts and
// published at /chat-data/posts.json), and a deterministic search over it.
// No embeddings and no model: tokens, light stemming and field weights, so
// the same question always finds the same posts, and a question nothing
// matches finds nothing rather than the nearest miss.

import { z } from "zod";
import { defineDataset } from "../core/source";

/** The site the index's site-relative urls are on. Links in the chat always
 *  point at production, like the profile's (a local build's posts are the
 *  same posts). */
export const SITE_ORIGIN = "https://tristantimblin.dev";

export const POST_KINDS = ["txt", "demo"] as const;
export type PostKind = (typeof POST_KINDS)[number];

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
		/** The opening prose as plain text, capped (src/lib/chat-posts.ts). */
		excerpt: z.string(),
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
const STOP = new Set(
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

// SEARCH ---------------------------------------------------------------------

/** Where a term was found, strongest first. */
export const FIELDS = ["title", "tags", "description", "headings", "excerpt"] as const;
export type Field = (typeof FIELDS)[number];

/** What a term found in each field is worth. The excerpt counts each
 *  mention, up to EXCERPT_CAP. */
export const WEIGHTS: Record<Field, number> = { title: 10, tags: 8, description: 5, headings: 4, excerpt: 1 };
export const EXCERPT_CAP = 3;
/** The least a post must score to be a match: one hit anywhere but the
 *  excerpt, or three mentions in it. Below it, nothing is returned. */
export const MIN_SCORE = 3;
/** A match must also score this share of the best one. */
export const RELATIVE_CUT = 0.25;
/** The most posts a search returns. */
export const MAX_RESULTS = 5;

export type Sort = "relevance" | "newest";

export interface SearchArgs {
	query: string;
	kind: "any" | PostKind;
	sort: Sort;
	limit: number;
}

export interface Hit {
	entry: PostEntry;
	score: number;
	/** The fields a term was found in, strongest first. */
	matched: Field[];
	/** The sentence of the description or excerpt the terms were found in,
	 *  as the site wrote it, cut to SNIPPET_MAX. */
	snippet?: string;
}

export interface SearchResult {
	/** The query's terms, as searched (stems). Empty: the newest posts. */
	terms: string[];
	/** The kind searched, after a demo word in the query turned "any" into
	 *  "demo". */
	kind: "any" | PostKind;
	sort: Sort;
	/** How many published entries of that kind there are. */
	total: number;
	hits: Hit[];
}

/** The longest snippet, in characters. */
export const SNIPPET_MAX = 180;

/** Each field's stems, once per entry. */
function fieldStems(e: PostEntry): Record<Field, string[]> {
	const tags = e.tags.flatMap((t) => [t, ...t.split("-")]);
	return {
		title: words(e.title).map(stem),
		tags: tags.flatMap((t) => words(t)).map(stem),
		description: words(e.description).map(stem),
		headings: e.headings.flatMap((h) => words(h)).map(stem),
		excerpt: words(e.excerpt).map(stem),
	};
}

/** The sentences of a text: split after . ! ? and at line breaks. */
const sentencesOf = (text: string) =>
	text
		.split(/(?<=[.!?])\s+|\n+/)
		.map((s) => s.trim())
		.filter(Boolean);

/** A sentence cut to SNIPPET_MAX at a word, with "…" when cut. */
function cut(s: string): string {
	if (s.length <= SNIPPET_MAX) return s;
	const at = s.lastIndexOf(" ", SNIPPET_MAX - 1);
	return `${s.slice(0, at > 40 ? at : SNIPPET_MAX - 1).replace(/[\s,;:.]+$/, "")}…`;
}

/** The description's or excerpt's sentence with the most terms in it. */
function snippetFor(e: PostEntry, terms: string[]): string | undefined {
	let best: { s: string; n: number } | undefined;
	for (const s of [...sentencesOf(e.description), ...sentencesOf(e.excerpt)]) {
		const stems = new Set(words(s).map(stem));
		const n = terms.filter((t) => stems.has(t)).length;
		if (n > 0 && (!best || n > best.n)) best = { s, n };
	}
	return best ? cut(best.s) : undefined;
}

/** Scores one entry: each term's worth in every field it's in. */
function score(e: PostEntry, terms: string[]): { score: number; matched: Field[]; found: number } {
	const f = fieldStems(e);
	let total = 0;
	let found = 0;
	const matched = new Set<Field>();
	for (const t of terms) {
		let worth = 0;
		for (const field of FIELDS) {
			const n = f[field].filter((w) => w === t).length;
			if (!n) continue;
			worth += field === "excerpt" ? Math.min(n, EXCERPT_CAP) * WEIGHTS.excerpt : WEIGHTS[field];
			matched.add(field);
		}
		if (worth > 0) found++;
		total += worth;
	}
	return { score: total, matched: FIELDS.filter((x) => matched.has(x)), found };
}

const newestFirst = (a: PostEntry, b: PostEntry) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0);

/** Searches the index. With terms: every entry of the kind that matches
 *  (MIN_SCORE, at least half the terms, RELATIVE_CUT of the best), by score
 *  then date, or by date with sort "newest". With none ("what did you write
 *  last?", "show me a demo"): the newest of the kind. At most `limit`
 *  (capped at MAX_RESULTS). A demo word in the query ("any demos about
 *  music?") narrows "any" to demos. */
export function searchPosts(index: PostEntry[], args: SearchArgs): SearchResult {
	const said = words(args.query);
	const kind = args.kind === "any" && said.some((w) => DEMO_WORDS.has(w)) ? "demo" : args.kind;
	const terms = queryTerms(args.query);
	const pool = index.filter((e) => kind === "any" || e.kind === kind);
	const limit = Math.max(1, Math.min(MAX_RESULTS, Math.floor(args.limit) || 1));
	if (!terms.length) {
		const hits = [...pool].sort(newestFirst).slice(0, limit).map((entry) => ({ entry, score: 0, matched: [] }));
		return { terms, kind, sort: "newest", total: pool.length, hits };
	}
	const need = Math.ceil(terms.length / 2);
	let hits = pool
		.map((entry) => ({ entry, ...score(entry, terms) }))
		.filter((h) => h.score >= MIN_SCORE && h.found >= need);
	const top = Math.max(0, ...hits.map((h) => h.score));
	hits = hits.filter((h) => h.score >= top * RELATIVE_CUT);
	hits.sort((a, b) => (args.sort === "newest" ? newestFirst(a.entry, b.entry) : b.score - a.score || newestFirst(a.entry, b.entry)));
	return {
		terms,
		kind,
		sort: args.sort,
		total: pool.length,
		hits: hits.slice(0, limit).map(({ entry, score, matched }) => {
			const snippet = snippetFor(entry, terms);
			return { entry, score, matched, ...(snippet ? { snippet } : {}) };
		}),
	};
}

/** An entry's absolute link. */
export const postUrl = (e: Pick<PostEntry, "url">) => new URL(e.url, SITE_ORIGIN).toString();
