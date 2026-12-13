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
export const FIELDS = ["title", "tags", "description", "headings", "body"] as const;
export type Field = (typeof FIELDS)[number];

/** What a term found in each field is worth. The body (every passage)
 *  counts each mention, up to BODY_CAP. */
export const WEIGHTS: Record<Field, number> = { title: 10, tags: 8, description: 5, headings: 4, body: 1 };
export const BODY_CAP = 3;
/** The least a post must score to be a match: one hit anywhere but the
 *  body, or three mentions in it. Below it, nothing is returned. */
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
	/** The sentence of the description or a passage the terms were found
	 *  in, as the site wrote it, cut to SNIPPET_MAX. */
	snippet?: string;
	/** The passage the terms were found in most (passageScore), whole. */
	passage?: Passage;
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
		body: e.passages.flatMap((p) => words(p.text)).map(stem),
	};
}

/** The sentences of a text: split after . ! ? or … (and a closing quote or
 *  bracket) before a capital, a digit or an opening quote, and at line
 *  breaks. The same cut the index makes passages with (src/lib/chat-posts.ts). */
export const sentencesOf = (text: string) =>
	text
		.split(/(?<=[.!?…]["”’)]?)\s+(?=[A-Z0-9"“‘(\[])|\n+/)
		.map((s) => s.trim())
		.filter(Boolean);

/** A sentence cut to SNIPPET_MAX at a word, with "…" when cut. */
function cut(s: string): string {
	if (s.length <= SNIPPET_MAX) return s;
	const at = s.lastIndexOf(" ", SNIPPET_MAX - 1);
	return `${s.slice(0, at > 40 ? at : SNIPPET_MAX - 1).replace(/[\s,;:.]+$/, "")}…`;
}

/** The description's or a passage's sentence with the most terms in it. */
function snippetFor(e: PostEntry, terms: string[]): string | undefined {
	let best: { s: string; n: number } | undefined;
	for (const s of [...sentencesOf(e.description), ...e.passages.flatMap((p) => sentencesOf(p.text))]) {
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
			worth += field === "body" ? Math.min(n, BODY_CAP) * WEIGHTS.body : WEIGHTS[field];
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
			const passage = rankPassages(entry, terms)[0]?.passage;
			return { entry, score, matched, ...(snippet ? { snippet } : {}), ...(passage ? { passage } : {}) };
		}),
	};
}

/** An entry's absolute link. */
export const postUrl = (e: Pick<PostEntry, "url">) => new URL(e.url, SITE_ORIGIN).toString();

// PASSAGES -------------------------------------------------------------------

/** What a term is worth in a passage: in its section's heading, and per
 *  mention in its text (up to PASSAGE_TEXT_CAP). */
export const PASSAGE_WEIGHTS = { heading: 3, text: 1 } as const;
export const PASSAGE_TEXT_CAP = 2;
/** What each term past the first a passage has adds: a passage with more
 *  of the question in it beats one that repeats one word. */
export const PASSAGE_SPREAD = 2;

export interface RankedPassage {
	passage: Passage;
	/** Its place in the post, from 0. */
	index: number;
	score: number;
	/** How many of the terms it has. */
	found: number;
}

/** One passage's score for the terms: each term's worth in its heading and
 *  its text, and the spread. */
export function passageScore(p: Passage, terms: string[]): { score: number; found: number } {
	const heading = new Set(words(p.heading ?? "").map(stem));
	const text = words(p.text).map(stem);
	let score = 0;
	let found = 0;
	for (const t of terms) {
		const n = text.filter((w) => w === t).length;
		const worth = (heading.has(t) ? PASSAGE_WEIGHTS.heading : 0) + Math.min(n, PASSAGE_TEXT_CAP) * PASSAGE_WEIGHTS.text;
		if (worth > 0) found++;
		score += worth;
	}
	return { score: found ? score + (found - 1) * PASSAGE_SPREAD : 0, found };
}

/** A post's passages the terms are in, best first (in the post's order on a
 *  tie). */
export function rankPassages(e: Pick<PostEntry, "passages">, terms: string[]): RankedPassage[] {
	if (!terms.length) return [];
	return e.passages
		.map((passage, index) => ({ passage, index, ...passageScore(passage, terms) }))
		.filter((r) => r.score > 0)
		.sort((a, b) => b.score - a.score || a.index - b.index);
}

// READING A POST -------------------------------------------------------------

/** Words that ask about a post without naming anything in it ("what's it
 *  about?", "quote something", "sum it up"): no term to look for. */
const READ_STOP = new Set(
	(
		"whats hows thats theres heres im ive id youve youre about say says said saying mean means meant explain explains summary summarize summarise " +
		"sum describe description gist point points main idea ideas quote quotes quoting excerpt part parts bit bits section sections sentence " +
		"line lines favorite favourite best key takeaway takeaways tldr tl dr overview cover covers covered go goes going like"
	).split(" "),
);

/** "how does it work?", "how is it built?", "what's under the hood?": a
 *  question about the mechanism, which a section like "How it's built"
 *  answers whatever its words. */
const HOW = /\bhow\b.*\b(?:work|works|working|built|build|builds|made|make|run|runs|function|functions|operate|operates)\b|\bunder the hood\b|\bmechanism\b|\barchitecture\b|\binternals\b/i;
/** The words such a section uses, looked for besides the question's. */
const HOW_TERMS = ["how", "built", "build", "run", "work", "made", "architecture"].map(stem);

/** The stems a question about one post looks for in it: its words less the
 *  stop words, the words that only ask about it (READ_STOP), and the post's
 *  own title's words (every passage is about those); plus the mechanism's
 *  words for a "how does it work". Empty: what the post is about. */
export function readTerms(question: string, e: Pick<PostEntry, "title">): string[] {
	const title = new Set(words(e.title).map(stem));
	const out: string[] = [];
	const add = (s: string) => !title.has(s) && !out.includes(s) && out.push(s);
	for (const w of words(question)) {
		if (STOP.has(w) || DEMO_WORDS.has(w) || READ_STOP.has(w) || w.length < 2) continue;
		add(stem(w));
	}
	if (HOW.test(question)) for (const s of HOW_TERMS) add(s);
	return out;
}

/** The most passages a reading returns. */
export const READ_MAX = 3;
/** A passage must score this share of the best one to be returned. */
export const READ_CUT = 0.5;
/** The longest quote a card shows, in characters: a sentence or two. */
export const QUOTE_MAX = 280;
/** What marks a quote cut short, at either end. */
export const ELLIPSIS = "…";

export interface ReadArgs {
	/** A slug, a few words of a title or topic, or "" for the newest post. */
	post: string;
	/** The visitor's question about it, in a few words; "" for what it's about. */
	question: string;
}

export interface Quoted {
	passage: Passage;
	/** The passage trimmed to a sentence or two around the best match, with
	 *  ELLIPSIS where it was cut: what a card shows. */
	quote: string;
	/** The one sentence with the most terms in it (the first, with none),
	 *  ELLIPSIS where it was cut: what the template quotes. */
	sentence: string;
}

export interface ReadResult {
	/** The post read, or null when `post` found none. */
	entry: PostEntry | null;
	/** "about": no question, the opening; "question": the passages that
	 *  answer it; "unmatched": a question the post has no passage for, so
	 *  the opening. */
	mode: "about" | "question" | "unmatched";
	terms: string[];
	passages: Quoted[];
	/** The post's section headings, in order. */
	outline: string[];
}

/** The post `post` names: its slug exactly (or as a slug would be written:
 *  "sub-human" for "subhumans" won't do, "no honey we have a dashboard at
 *  home" will), else the best match of a search, else for no topic at all
 *  ("", "your latest") the newest written post. */
export function findPost(index: PostEntry[], post: string): PostEntry | null {
	const q = post.trim().toLowerCase();
	const asSlug = q.replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
	const exact = index.find((e) => e.slug === q || e.slug === asSlug);
	if (exact) return exact;
	const found = searchPosts(index, { query: post, kind: "any", sort: "relevance", limit: 1 });
	if (found.terms.length) return found.hits[0]?.entry ?? null;
	// No topic: the newest of the kind a demo word asked for, else a post.
	const kind = found.kind === "demo" ? "demo" : "txt";
	return [...index].filter((e) => e.kind === kind).sort(newestFirst)[0] ?? null;
}

/** A passage cut to a sentence or two (`most`): the sentence with the most
 *  terms in it (the first, with none), and the one after it while they fit
 *  in QUOTE_MAX (a passage that fits is whole); a sentence longer than that
 *  is cut at a word. ELLIPSIS marks each end that isn't the passage's. */
export function trimQuote(text: string, terms: string[], most = 2): string {
	if (text.length <= QUOTE_MAX && most > 1) return text.replace(/\s*\n\s*/g, " ");
	const ss = sentencesOf(text);
	let at = 0;
	let best = 0;
	ss.forEach((s, i) => {
		const stems = new Set(words(s).map(stem));
		const n = terms.filter((t) => stems.has(t)).length;
		if (n > best) [at, best] = [i, n];
	});
	let q = ss[at]!;
	let end = at;
	if (most > 1 && ss[at + 1] && q.length + 1 + ss[at + 1]!.length <= QUOTE_MAX) q = `${q} ${ss[++end]!}`;
	let cutEnd = end < ss.length - 1;
	if (q.length > QUOTE_MAX) {
		const sp = q.lastIndexOf(" ", QUOTE_MAX - 1);
		q = q.slice(0, sp > 40 ? sp : QUOTE_MAX - 1).replace(/[\s,;:.]+$/, "");
		cutEnd = true;
	}
	return `${at > 0 ? `${ELLIPSIS} ` : ""}${q}${cutEnd ? ` ${ELLIPSIS}` : ""}`;
}

/** Reads one post for a question: the passages that answer it (READ_MAX at
 *  most, each READ_CUT of the best), or with no question, or none that
 *  answers it, the opening passage; and the outline. A post with no prose
 *  (a demo) reads as its description. */
export function readPost(index: PostEntry[], args: ReadArgs): ReadResult {
	const entry = findPost(index, args.post);
	if (!entry) return { entry: null, mode: "about", terms: [], passages: [], outline: [] };
	const passages: Passage[] = entry.passages.length ? entry.passages : entry.description ? [{ text: entry.description }] : [];
	const terms = readTerms(args.question, entry);
	const ranked = rankPassages({ passages }, terms);
	const best = ranked[0]?.score ?? 0;
	const picked = ranked.filter((r) => r.score >= best * READ_CUT).slice(0, READ_MAX);
	const mode = !terms.length ? "about" : picked.length ? "question" : "unmatched";
	const chosen = picked.length ? picked.map((r) => r.passage) : passages.slice(0, 1);
	return {
		entry,
		mode,
		terms,
		passages: chosen.map((passage) => {
			const t = mode === "question" ? terms : [];
			return { passage, quote: trimQuote(passage.text, t), sentence: trimQuote(passage.text, t, 1) };
		}),
		outline: entry.headings,
	};
}

/** A passage's absolute link: the post, at its section when it has one. */
export const passageUrl = (e: Pick<PostEntry, "url">, p: Passage) => `${postUrl(e)}${p.anchor ? `#${p.anchor}` : ""}`;
