// The posts capability's data: the site's posts and demos as one small index
// (src/data/posts.json, written from src/content by src/lib/chat-posts.ts and
// published at /chat-data/posts.json), and a deterministic search over it.
// No embeddings and no model: tokens, light stemming, field weights and
// BM25, so the same question always finds the same posts, and a question
// nothing matches finds nothing rather than the nearest miss.
//
// Article first: a post is ranked by how much it is ABOUT the question (its
// title, tags, description and headings, then how much of its prose covers
// it), and only then are its passages ranked for the best lines in it. The
// lines across every post (whatever each is about) are a second pool, for
// "where did you say X?". The writing tool (capabilities/writing.ts) reads
// both; the quote tool (capabilities/quote.ts) checks a quote against a
// post's own words (matchQuote). The contents list (contentsList) is what
// the system prompt carries of every post.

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
// ARTICLE-FIRST. A post is scored as a whole: what it is about (its title,
// tags, description and section headings, weighted heavily) and how much of
// its prose speaks to the question (BM25 over the whole article, scaled by
// how many of the question's terms it has, plus how many passages they're
// spread over). A lone strong sentence in a post about something else can't
// outrank a post that is about the topic: the body's evidence saturates
// (BM25's k1), and the spread counts passages, not mentions.

/** Where a term was found, strongest first. */
export const FIELDS = ["title", "tags", "description", "headings", "body"] as const;
export type Field = (typeof FIELDS)[number];

/** What a term in each of an article's fields of what it is about is
 *  worth: each field counts a term once. The body is scored by BM25. */
export const WEIGHTS: Record<Exclude<Field, "body">, number> = { title: 10, tags: 8, description: 6, headings: 5 };
/** What a query of two or more terms is worth when every one of them is in
 *  one of an article's phrases (its title, a tag, its description, a
 *  heading): "machine learning" in a tag is what the post is about, where
 *  "machine" and "learn" apart in the prose are a coincidence. */
export const PHRASE_BONUS = 10;
/** BM25's knobs: term-frequency saturation and length normalisation. */
export const BM25_K1 = 1.2;
export const BM25_B = 0.75;
/** What the body's BM25 (summed over the terms, scaled by the share of
 *  terms the body has) is worth against the fields above. */
export const BODY_WEIGHT = 3;
/** What each passage a term is in adds, up to SPREAD_CAP passages: an
 *  article that keeps coming back to it beats one that mentions it once. */
export const SPREAD_WEIGHT = 1;
export const SPREAD_CAP = 4;
/** The least an article must score to be a match. Below it, nothing. */
export const MIN_SCORE = 4;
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
	/** The post's own passage the terms are in most (passageScore), whole. */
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

/** The words of an article's fields, as stems. */
interface Doc {
	title: Set<string>;
	tags: Set<string>;
	description: Set<string>;
	headings: Set<string>;
	/** Each tag's and each heading's stems, the title's and the
	 *  description's: the phrases a whole query may sit in. */
	phrases: Set<string>[];
	/** Each of the author's own passages, as stems (a block quote's words
	 *  count as no one's evidence). */
	passages: string[][];
	/** Every body stem's count, and the body's length in stems. */
	tf: Map<string, number>;
	length: number;
}

/** The corpus as the scoring reads it: each article's stems, how many
 *  articles each stem is in, the mean body length. Computed once per index
 *  (the Worker's dataset is cached), kept by identity. */
interface Corpus {
	docs: Map<PostEntry, Doc>;
	df: Map<string, number>;
	/** How many articles each stem is in anywhere (title, tags,
	 *  description, headings or body): what a field match's rarity reads. */
	anyDf: Map<string, number>;
	/** How many passages each stem is in, across the corpus: the lines'
	 *  rarity. */
	pdf: Map<string, number>;
	passages: number;
	n: number;
	avgdl: number;
}

const corpora = new WeakMap<PostEntry[], Corpus>();

function docOf(e: PostEntry): Doc {
	const tags = e.tags.flatMap((t) => [t, ...t.split("-")]);
	const passages = e.passages.filter((p) => !p.quoted).map((p) => words(p.text).map(stem));
	const tf = new Map<string, number>();
	for (const p of passages) for (const w of p) tf.set(w, (tf.get(w) ?? 0) + 1);
	return {
		title: new Set(words(e.title).map(stem)),
		tags: new Set(tags.flatMap((t) => words(t)).map(stem)),
		description: new Set(words(e.description).map(stem)),
		headings: new Set(e.headings.flatMap((h) => words(h)).map(stem)),
		phrases: [e.title, e.description, ...e.tags.map((t) => t.replace(/-/g, " ")), ...e.headings].map((x) => new Set(words(x).map(stem))),
		passages,
		tf,
		length: passages.reduce((n, p) => n + p.length, 0),
	};
}

/** The corpus statistics of an index. */
export function corpus(index: PostEntry[]): Corpus {
	const had = corpora.get(index);
	if (had) return had;
	const docs = new Map(index.map((e) => [e, docOf(e)] as const));
	const df = new Map<string, number>();
	const anyDf = new Map<string, number>();
	const pdf = new Map<string, number>();
	let passages = 0;
	for (const d of docs.values()) {
		for (const w of d.tf.keys()) df.set(w, (df.get(w) ?? 0) + 1);
		for (const w of new Set([...d.title, ...d.tags, ...d.description, ...d.headings, ...d.tf.keys()])) anyDf.set(w, (anyDf.get(w) ?? 0) + 1);
		for (const p of d.passages) {
			passages++;
			for (const w of new Set(p)) pdf.set(w, (pdf.get(w) ?? 0) + 1);
		}
	}
	const bodies = [...docs.values()].filter((d) => d.length > 0);
	const c: Corpus = { docs, df, anyDf, pdf, passages, n: index.length, avgdl: bodies.length ? bodies.reduce((n, d) => n + d.length, 0) / bodies.length : 1 };
	corpora.set(index, c);
	return c;
}

/** BM25's inverse document frequency: rarer across articles is worth more. */
const idf = (n: number, df: number) => Math.log(1 + (n - df + 0.5) / (df + 0.5));

export interface ArticleScore {
	score: number;
	/** The part of it from what the article is about (title, tags,
	 *  description, headings). */
	about: number;
	/** The part from its prose: BM25, scaled by the terms' coverage, plus
	 *  the spread. */
	body: number;
	/** How many of the terms it has anywhere. */
	found: number;
	/** How many of the author's passages have one of the terms. */
	spread: number;
	matched: Field[];
}

/** One article's relevance to the terms, as a whole (see SEARCH above). */
export function articleScore(e: PostEntry, terms: string[], c: Corpus = corpus([e])): ArticleScore {
	const d = c.docs.get(e) ?? docOf(e);
	let about = 0;
	let bm25 = 0;
	let found = 0;
	let inBody = 0;
	const matched = new Set<Field>();
	// A field match is worth its weight times the term's rarity across the
	// articles, from half (in every article) to whole (in one): "internal"
	// says more about a post than "tool" does.
	const rare = (t: string) => 0.5 + (0.5 * idf(c.n, c.anyDf.get(t) ?? 1)) / idf(c.n, 1);
	for (const t of terms) {
		let any = false;
		for (const f of ["title", "tags", "description", "headings"] as const)
			if (d[f].has(t)) {
				about += WEIGHTS[f] * rare(t);
				matched.add(f);
				any = true;
			}
		const tf = d.tf.get(t) ?? 0;
		if (tf) {
			const norm = 1 - BM25_B + (BM25_B * d.length) / c.avgdl;
			bm25 += (idf(c.n, c.df.get(t) ?? 0) * tf * (BM25_K1 + 1)) / (tf + BM25_K1 * norm);
			matched.add("body");
			inBody++;
			any = true;
		}
		if (any) found++;
	}
	if (terms.length > 1 && d.phrases.some((ph) => terms.every((t) => ph.has(t)))) about += PHRASE_BONUS;
	const spread = d.passages.filter((p) => terms.some((t) => p.includes(t))).length;
	const coverage = terms.length ? inBody / terms.length : 0;
	const body = BODY_WEIGHT * bm25 * coverage + SPREAD_WEIGHT * Math.min(spread, SPREAD_CAP);
	const score = Math.round((about + body) * 100) / 100;
	return { score, about: Math.round(about * 100) / 100, body: Math.round(body * 100) / 100, found, spread, matched: FIELDS.filter((x) => matched.has(x)) };
}

export interface RankedArticle extends ArticleScore {
	entry: PostEntry;
}

/** The articles that match the terms, best first (newest first on a tie):
 *  at least MIN_SCORE, at least half the terms, and RELATIVE_CUT of the
 *  best. */
export function rankArticles(index: PostEntry[], terms: string[], pool: PostEntry[] = index): RankedArticle[] {
	if (!terms.length) return [];
	const c = corpus(index);
	const need = Math.ceil(terms.length / 2);
	const ranked = pool
		.map((entry) => ({ entry, ...articleScore(entry, terms, c) }))
		.filter((a) => a.score >= MIN_SCORE && a.found >= need);
	const top = Math.max(0, ...ranked.map((a) => a.score));
	return ranked.filter((a) => a.score >= top * RELATIVE_CUT).sort((a, b) => b.score - a.score || newestFirst(a.entry, b.entry));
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
function cut(s: string, max = SNIPPET_MAX): string {
	if (s.length <= max) return s;
	const at = s.lastIndexOf(" ", max - 1);
	return `${s.slice(0, at > 40 ? at : max - 1).replace(/[\s,;:.]+$/, "")}…`;
}

/** The sentence of a text with the most of the terms in it (the first on
 *  a tie), or undefined when none has one. */
export function bestSentence(text: string, terms: string[]): string | undefined {
	let best: { s: string; n: number } | undefined;
	for (const s of sentencesOf(text)) {
		const stems = new Set(words(s).map(stem));
		const n = terms.filter((t) => stems.has(t)).length;
		if (n > 0 && (!best || n > best.n)) best = { s, n };
	}
	return best?.s;
}

/** The description's or one of the author's passages' sentence with the
 *  most terms in it. */
function snippetFor(e: PostEntry, terms: string[]): string | undefined {
	const s = bestSentence([e.description, ...e.passages.filter((p) => !p.quoted).map((p) => p.text)].join("\n"), terms);
	return s ? cut(s) : undefined;
}

const newestFirst = (a: PostEntry, b: PostEntry) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0);

/** Searches the index for a list of posts. With terms: the articles that
 *  match (rankArticles), by relevance, or by date with sort "newest". With
 *  none ("what did you write last?", "show me a demo"): the newest of the
 *  kind. At most `limit` (capped at MAX_RESULTS). A demo word in the query
 *  ("any demos about music?") narrows "any" to demos. */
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
	// A post the list names is about the topic, or keeps coming back to it:
	// a lone mention in its prose is a line for the writing tool, not a post
	// "about" it.
	const ranked = rankArticles(index, terms, pool).filter((a) => a.about > 0 || a.spread >= 2);
	if (args.sort === "newest") ranked.sort((a, b) => newestFirst(a.entry, b.entry));
	return {
		terms,
		kind,
		sort: args.sort,
		total: pool.length,
		hits: ranked.slice(0, limit).map(({ entry, score, matched }) => {
			const snippet = snippetFor(entry, terms);
			const passage = rankPassages(entry, terms)[0]?.passage;
			return { entry, score, matched, ...(snippet ? { snippet } : {}), ...(passage ? { passage } : {}) };
		}),
	};
}

/** An entry's absolute link. */
export const postUrl = (e: Pick<PostEntry, "url">) => new URL(e.url, SITE_ORIGIN).toString();

/** A passage's absolute link: the post, at its section when it has one. */
export const passageUrl = (e: Pick<PostEntry, "url">, p: Pick<Passage, "anchor">) => `${postUrl(e)}${p.anchor ? `#${p.anchor}` : ""}`;

// PASSAGES -------------------------------------------------------------------
// The lines: passages scored on their own, wherever they are and whatever
// their article is about, for "where did you write about X?".

/** What a term is worth in a passage: in its section's heading, and per
 *  mention in its text (up to PASSAGE_TEXT_CAP), each times the term's
 *  rarity across the corpus's passages. */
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
 *  its text (times `rarity`, 1 without a corpus), and the spread. A block
 *  quote's passage scores nothing: it isn't the author's. */
export function passageScore(p: Passage, terms: string[], rarity: (t: string) => number = () => 1): { score: number; found: number } {
	if (p.quoted) return { score: 0, found: 0 };
	const heading = new Set(words(p.heading ?? "").map(stem));
	const text = words(p.text).map(stem);
	let score = 0;
	let found = 0;
	for (const t of terms) {
		const n = text.filter((w) => w === t).length;
		const worth = ((heading.has(t) ? PASSAGE_WEIGHTS.heading : 0) + Math.min(n, PASSAGE_TEXT_CAP) * PASSAGE_WEIGHTS.text) * rarity(t);
		if (worth > 0) found++;
		score += worth;
	}
	return { score: found ? Math.round((score + (found - 1) * PASSAGE_SPREAD) * 100) / 100 : 0, found };
}

/** A post's passages the terms are in, best first (in the post's order on a
 *  tie). */
export function rankPassages(e: Pick<PostEntry, "passages">, terms: string[], rarity?: (t: string) => number): RankedPassage[] {
	if (!terms.length) return [];
	return e.passages
		.map((passage, index) => ({ passage, index, ...passageScore(passage, terms, rarity) }))
		.filter((r) => r.score > 0)
		.sort((a, b) => b.score - a.score || a.index - b.index);
}

// WRITING --------------------------------------------------------------------
// The writing tool's reading: one question, two pools the model picks from.
// `articles`: the posts most about it, best first (rankArticles), each whole,
// with its best lines marked. `lines`: the passages that speak to it most,
// across every post whatever it's about, each with its post and whether
// that post is about the question or only mentions it in passing.

/** Words a question about writing uses that name no topic: asking about a
 *  post ("what's it about?", "quote something"), a view ("what do you
 *  think about…"), or a mention ("did you ever mention…"). */
const WRITING_STOP = new Set(
	(
		"whats hows thats theres heres im ive id youve youre about say says said saying mean means meant explain explains summary summarize summarise " +
		"sum describe description gist point points main idea ideas quote quotes quoting excerpt part parts bit bits section sections sentence " +
		"line lines favorite favourite best key takeaway takeaways tldr tl dr overview cover covers covered go goes going like " +
		"think thinks thought thoughts opinion opinions view views feel feels felt mention mentions mentioned talk talked talking " +
		"remember recall where anywhere ever"
	).split(" "),
);

/** "how does it work?", "how is it built?", "what's under the hood?": a
 *  question about the mechanism, which a section like "How it's built"
 *  answers whatever its words. */
const HOW = /\bhow\b.*\b(?:work|works|working|built|build|builds|made|make|run|runs|function|functions|operate|operates)\b|\bunder the hood\b|\bmechanism\b|\barchitecture\b|\binternals\b/i;
/** The words such a section uses, looked for besides the question's. */
const HOW_TERMS = ["how", "built", "build", "run", "work", "made", "architecture"].map(stem);

/** The stems a writing question searches for: its words less the stop
 *  words and the words that only ask about writing; plus the mechanism's
 *  words for a "how does it work". Empty: no topic. */
export function writingTerms(question: string): string[] {
	const out: string[] = [];
	for (const w of words(question)) {
		if (STOP.has(w) || DEMO_WORDS.has(w) || WRITING_STOP.has(w) || w.length < 2) continue;
		const s = stem(w);
		if (!out.includes(s)) out.push(s);
	}
	if (HOW.test(question)) for (const s of HOW_TERMS) if (!out.includes(s)) out.push(s);
	return out;
}

/** The most articles a reading returns: one, a second within
 *  SECOND_SHARE of the first, a third only within THIRD_SHARE. */
export const MAX_ARTICLES = 3;
export const SECOND_SHARE = 0.5;
export const THIRD_SHARE = 0.85;
/** The most lines, and the share of the best line a line must score. */
export const MAX_LINES = 3;
export const LINE_CUT = 0.5;
/** The least a line must score, rarity-weighted. */
export const MIN_LINE = 1.5;
/** An article's best lines marked in its text, at most. */
export const MARKED = 3;
/** The most of an article's text a reading carries, in characters. The
 *  longest post (about 7 KB) fits whole; a longer one keeps its intro and
 *  the sections its best lines are in, in order, until this is reached. */
export const ARTICLE_TEXT_MAX = 9_000;

/** A section of a post: its heading (none for the intro), anchor and
 *  passages. */
export interface Section {
	heading?: string;
	anchor?: string;
	passages: { passage: Passage; index: number }[];
}

/** A post's passages grouped by section, in order. */
export function sectionsOf(e: Pick<PostEntry, "passages">): Section[] {
	const out: Section[] = [];
	e.passages.forEach((passage, index) => {
		const last = out.at(-1);
		if (last && last.anchor === passage.anchor) last.passages.push({ passage, index });
		else out.push({ ...(passage.heading ? { heading: passage.heading, anchor: passage.anchor } : {}), passages: [{ passage, index }] });
	});
	return out;
}

export interface ReadArticle {
	entry: PostEntry;
	/** Its relevance to the question (0 for one read by name with no
	 *  question). */
	score: number;
	/** True when the question's words are only in its prose, not in what
	 *  it is about (title, tags, description, headings): a passing mention. */
	passing: boolean;
	/** Its best passages for the question, best first (indexes into the
	 *  post's passages). */
	best: number[];
	/** Its sections as carried: all of them, or (past ARTICLE_TEXT_MAX) the
	 *  intro and the ones with its best lines; for a passing mention, only
	 *  the sections its best lines are in. */
	sections: Section[];
	/** True when some sections were left out for length. */
	partial: boolean;
}

export interface ReadLine {
	entry: PostEntry;
	passage: Passage;
	index: number;
	score: number;
	/** Its best sentence for the question. */
	sentence: string;
	/** Whether its post is about the question (one of the articles that
	 *  match it), or only mentions it in passing. */
	about: boolean;
	/** Someone else's words the post quotes (a block quote), by whom: there
	 *  so "where did you say X?" about words that aren't his finds whose
	 *  they are. Never his to quote. */
	by?: string;
}

export interface WritingArgs {
	/** The visitor's question, in a few plain words; "" for what a post is
	 *  about. */
	question: string;
	/** Posts the model names (slugs, from the contents list or the post on
	 *  screen); empty to let the search choose. */
	posts: string[];
}

export interface WritingResult {
	terms: string[];
	/** How the articles were chosen: "search" (the question's best), "named"
	 *  (the slugs given), "newest" (no question, no posts). */
	chosen: "search" | "named" | "newest";
	articles: ReadArticle[];
	lines: ReadLine[];
	/** Slugs asked for that the index doesn't have. */
	unknown: string[];
}

/** The article as carried: its sections, whole, until ARTICLE_TEXT_MAX;
 *  past it, the intro and the best lines' sections first. */
function carried(e: PostEntry, best: number[], passing = false): { sections: Section[]; partial: boolean } {
	const all = sectionsOf(e);
	const size = (s: Section) => s.passages.reduce((n, p) => n + p.passage.text.length + 2, (s.heading?.length ?? 0) + 4);
	const holds = (s: Section) => best.some((i) => s.passages.some((p) => p.index === i));
	// A passing mention carries only the sections it's in: the rest of the
	// post is about something else.
	if (passing && best.length) return { sections: all.filter(holds), partial: all.some((s) => !holds(s)) };
	if (all.reduce((n, s) => n + size(s), 0) <= ARTICLE_TEXT_MAX) return { sections: all, partial: false };
	const want = new Set<Section>([all[0]!]);
	for (const i of best) {
		const s = all.find((x) => x.passages.some((p) => p.index === i));
		if (s) want.add(s);
	}
	let total = 0;
	const keep = new Set<Section>();
	for (const s of [...want, ...all]) {
		if (keep.has(s) || total + size(s) > ARTICLE_TEXT_MAX) continue;
		keep.add(s);
		total += size(s);
	}
	return { sections: all.filter((s) => keep.has(s)), partial: true };
}

/** Reads the writing for a question: the articles most about it and the
 *  lines that speak to it most (see WRITING above). Named posts are read
 *  whatever their score (in relevance order); with no question and no
 *  posts, the newest written post. A line already inside a returned
 *  article isn't repeated in `lines`: it's marked in the article. */
export function readWriting(index: PostEntry[], args: WritingArgs): WritingResult {
	const terms = writingTerms(args.question);
	const c = corpus(index);
	const rarity = (t: string) => Math.max(0.2, idf(c.passages, c.pdf.get(t) ?? 0) / 2);
	const named = [...new Set(args.posts)];
	const unknown = named.filter((s) => !index.some((e) => e.slug === s));
	const ranked = rankArticles(index, terms);
	let chosen: WritingResult["chosen"];
	let picks: { entry: PostEntry; score: number; about?: number }[];
	if (named.length - unknown.length > 0) {
		chosen = "named";
		picks = named
			.map((s) => index.find((e) => e.slug === s))
			.filter((e): e is PostEntry => !!e)
			.map((entry) => ({ entry, ...(terms.length ? articleScore(entry, terms, c) : { score: 0, about: 0 }) }))
			.sort((a, b) => b.score - a.score)
			.slice(0, MAX_ARTICLES);
	} else if (terms.length) {
		chosen = "search";
		const top = ranked[0]?.score ?? 0;
		// After the first, only posts about it (a term in what they're about,
		// not only in their prose): a passing mention is a line, not an article.
		const about = ranked.filter((a, i) => i === 0 || a.about > 0);
		picks = about.filter((a, i) => i === 0 || (i === 1 && a.score >= top * SECOND_SHARE) || (i === 2 && a.score >= top * THIRD_SHARE)).slice(0, MAX_ARTICLES);
	} else {
		chosen = "newest";
		const newest = index.filter((e) => e.kind === "txt").sort(newestFirst)[0];
		picks = newest ? [{ entry: newest, score: 0 }] : [];
	}
	const articles: ReadArticle[] = picks.map(({ entry, score, about }) => {
		const best = rankPassages(entry, terms, rarity)
			.slice(0, MARKED)
			.map((r) => r.index);
		// A post the search found only in its prose is a passing mention; one
		// named (the post on screen) is read whole whatever it's about.
		const passing = chosen === "search" && terms.length > 0 && !about;
		return { entry, score, passing, best, ...carried(entry, best, passing) };
	});
	// The lines: every post's passages, best first, past MIN_LINE and
	// LINE_CUT of the best, those inside a returned article left out.
	const inArticle = (e: PostEntry, i: number) => articles.some((a) => a.entry === e && a.sections.some((s) => s.passages.some((p) => p.index === i)));
	const about = new Set(ranked.filter((a) => a.about > 0).map((a) => a.entry));
	const need = Math.ceil(terms.length / 2);
	const all = terms.length
		? index.flatMap((entry) => rankPassages(entry, terms, rarity).map((r) => ({ entry, ...r }))).filter((r) => r.score >= MIN_LINE && r.found >= need)
		: [];
	all.sort((a, b) => b.score - a.score || newestFirst(a.entry, b.entry) || a.index - b.index);
	const bestLine = all[0]?.score ?? 0;
	const lines: ReadLine[] = all
		.filter((r) => r.score >= bestLine * LINE_CUT)
		.slice(0, MAX_LINES)
		.filter((r) => !inArticle(r.entry, r.index))
		.map((r) => ({ entry: r.entry, passage: r.passage, index: r.index, score: r.score, sentence: bestSentence(r.passage.text, terms) ?? sentencesOf(r.passage.text)[0]!, about: about.has(r.entry) }));
	// And the one block quote (someone else's words) that matches best, if
	// any, outside the articles: labelled whose it is.
	const quoted = terms.length
		? index
				.flatMap((entry) =>
					entry.passages.flatMap((passage, i) => {
						if (!passage.quoted || inArticle(entry, i)) return [];
						const r = passageScore({ ...passage, quoted: undefined }, terms, rarity);
						return r.score >= MIN_LINE && r.found >= need ? [{ entry, passage, index: i, score: r.score }] : [];
					}),
				)
				.sort((a, b) => b.score - a.score)[0]
		: undefined;
	if (quoted)
		lines.push({
			...quoted,
			sentence: bestSentence(quoted.passage.text, terms) ?? sentencesOf(quoted.passage.text)[0]!,
			about: about.has(quoted.entry),
			by: quoted.passage.by ?? "someone else",
		});
	return { terms, chosen, articles, lines, unknown };
}

/** An article as the model reads it: its sections, each a heading line
 *  ("## How it's built", "## Intro" for the opening), its passages a blank
 *  line apart; a best line's passage starts "» "; a block quote's passage
 *  starts "[quoted, by Brace Sproul / LangChain, not Tristan] ". */
export function articleText(a: Pick<ReadArticle, "sections" | "best">, intro = "Intro"): string {
	// "»1 " on the best line, "»2 " the next: the model reads the rank, not
	// only the document's order.
	const rank = new Map(a.best.map((i, n) => [i, n + 1]));
	return a.sections
		.map((s) => {
			const body = s.passages
				.map(({ passage: p, index }) => `${rank.has(index) ? `»${rank.get(index)} ` : ""}${p.quoted ? `[quoted, by ${p.by ?? "someone else"}, not Tristan] ` : ""}${p.text}`)
				.join("\n\n");
			return `## ${s.heading ?? intro}\n${body}`;
		})
		.join("\n\n");
}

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

// QUOTING --------------------------------------------------------------------
// A quote the model picks must be the post's own words: one unbroken run of
// the author's text, found as written (forQuote's comparison), snapped to
// whole sentences.

/** Text as quotes are compared: curly quotes and apostrophes straight,
 *  dashes plain, "..." as "…", spaces collapsed, lowercase. The reply check
 *  (ai/grounding.ts misquoted) and the tray's highlight (src/chat/tray.ts)
 *  compare the same way. */
export const forQuote = (s: string) =>
	s
		.replace(/[“”„‟″]/g, '"')
		.replace(/[‘’‚‛′]/g, "'")
		.replace(/[–—]/g, "-")
		.replace(/\.{3}/g, "…")
		.replace(/\s+/g, " ")
		.toLowerCase();

/** `forQuote` of a text, with where each of its characters came from in
 *  the text, so a match maps back to the words as written. */
export function quoteIndex(text: string): { norm: string; at: number[] } {
	let norm = "";
	const at: number[] = [];
	for (let i = 0; i < text.length; i++) {
		const ch = text[i]!;
		if (/\s/.test(ch)) {
			if (norm.endsWith(" ") || !norm) continue;
			norm += " ";
			at.push(i);
			continue;
		}
		if (ch === "." && text.startsWith("...", i)) {
			norm += "…";
			at.push(i);
			i += 2;
			continue;
		}
		const n = forQuote(ch);
		for (const c of n) {
			norm += c;
			at.push(i);
		}
	}
	return { norm, at };
}

/** What may wrap a quote's words without being them. */
const QUOTE_EDGES = /^[\s"'“”‘’.…,;:!?-]+|[\s"'“”‘’.…,;:!?-]+$/g;
/** The fewest words a quote may have. */
export const QUOTE_MIN_WORDS = 5;
/** The longest a snapped quote may be; past it, the exact run is kept. */
export const QUOTE_MAX = 420;

export type QuoteMatch =
	| { ok: true; passage: Passage; index: number; text: string }
	| { ok: false; reason: string };

/** Where a sentence of a passage starts and ends. */
function sentenceSpans(text: string): [number, number][] {
	const out: [number, number][] = [];
	const re = /(?<=[.!?…]["”’)]?)\s+(?=[A-Z0-9"“‘(\[])|\n+/g;
	let start = 0;
	for (let m = re.exec(text); m; m = re.exec(text)) {
		out.push([start, m.index]);
		start = m.index + m[0].length;
	}
	out.push([start, text.length]);
	return out;
}

/** Finds a quote in a post: the model's words, edges trimmed, compared as
 *  forQuote does, must be one unbroken run (no ellipsis inside) of at least
 *  QUOTE_MIN_WORDS words in one of the author's passages. The match is
 *  snapped out to the whole sentences it touches, as written (up to
 *  QUOTE_MAX; a longer span keeps the exact run, an ellipsis at each cut
 *  end). A run in a block quote is someone else's, and fails. */
export function matchQuote(e: PostEntry, quote: string, index?: PostEntry[]): QuoteMatch {
	const q = forQuote(quote).replace(QUOTE_EDGES, "");
	if (/…/.test(q)) return { ok: false, reason: "a quote must be one unbroken run of the post's words: no ellipsis inside it. Quote one run." };
	if (words(q).length < QUOTE_MIN_WORDS) return { ok: false, reason: `a quote needs at least ${QUOTE_MIN_WORDS} words of the post.` };
	let other: Passage | undefined;
	for (const [i, p] of e.passages.entries()) {
		const { norm, at } = quoteIndex(p.text);
		const k = norm.indexOf(q);
		if (k < 0) continue;
		if (p.quoted) {
			other = p;
			continue;
		}
		const start = at[k]!;
		const end = at[k + q.length - 1]! + 1;
		const spans = sentenceSpans(p.text).filter(([s, t]) => t > start && s < end);
		const from = spans[0]?.[0] ?? start;
		const to = spans.at(-1)?.[1] ?? end;
		let text = p.text.slice(from, to);
		if (text.length > QUOTE_MAX) {
			text = `${start > from ? "… " : ""}${p.text.slice(start, end).trim()}${end < to ? " …" : ""}`;
		}
		return { ok: true, passage: p, index: i, text: text.replace(/\s*\n\s*/g, " ").trim() };
	}
	if (other) return { ok: false, reason: `those are ${other.by ?? "someone else"}'s words, quoted in the post, not Tristan's. Quote his own words.` };
	const elsewhere = index?.find((x) => x !== e && x.passages.some((p) => !p.quoted && quoteIndex(p.text).norm.includes(q)));
	if (elsewhere) return { ok: false, reason: `those words are in "${elsewhere.title}" (${elsewhere.slug}), not "${e.title}". Attribute them to the post they're from.` };
	return { ok: false, reason: `those words aren't in "${e.title}" as written. Copy one run of its text exactly.` };
}
