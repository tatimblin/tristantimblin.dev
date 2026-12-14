// The search over the posts index (posts.ts): tokens, light stemming,
// field weights and BM25, so the same question always finds the same posts,
// and a question nothing matches finds nothing rather than the nearest miss.
//
// Article first: a post is ranked by how much it is ABOUT the question (its
// title, tags, description and headings, then how much of its prose covers
// it), and only then are its passages ranked for the best lines in it. The
// lines across every post (whatever each is about) are a second pool, for
// "where did you say X?" (posts-writing.ts reads both).

import type { Passage, PostEntry, PostKind } from "@whois/domain/posts";
import { DEMO_WORDS, newestFirst, queryTerms, stem, words } from "./posts";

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
export const idf = (n: number, df: number) => Math.log(1 + (n - df + 0.5) / (df + 0.5));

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
