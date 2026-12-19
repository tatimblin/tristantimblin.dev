// The search over the posts index (posts.ts), and the writing tool's reading
// of it: a plain word matcher, so the same question always finds the same
// posts, and a question nothing matches finds nothing rather than the
// nearest miss.
//
// A post is ranked by how much it is ABOUT the question (each term in its
// title, tags, description or headings), then by how many of its passages
// come back to it, so a lone strong sentence in a post about something else
// never outranks a post about the topic. Its passages are ranked for its
// best lines. Someone else's words (a block quote) are never his evidence:
// they are a lane of their own, labelled whose they are.

import type { Passage, PostEntry, PostKind } from "@whois/domain/posts";
import { DEMO_WORDS, newestFirst, queryTerms, STOP, stem, words } from "./posts";

/** A term in one of a post's fields (title, tags, description, headings);
 *  and each term again when one field has them all ("internal tools" in
 *  its tags is what it's about, where the words apart are a coincidence). */
const FIELD_HIT = 3;
/** A term in a passage's heading (a mention in its text is 1, up to two). */
const HEADING_HIT = 3;
/** Each term past the first a passage has; each pair of the question's
 *  terms side by side in it ("window control"). */
const PASSAGE_SPREAD = 2;
const ADJACENT = 3;
/** A match must score this share of the best one. */
const RELATIVE_CUT = 0.25;
/** The most posts a search returns. */
const MAX_RESULTS = 5;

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
	/** The post's own passage the terms are in most, whole. */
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

const stemsOf = (text: string) => new Set(words(text).map(stem));

/** One post's relevance to the terms, as a whole: `about` the part from its
 *  fields (0: a passing mention), `spread` how many of his own passages
 *  have a term, `found` how many of the terms it has anywhere. */
function articleScore(entry: PostEntry, terms: string[]) {
	const fields = [entry.title, entry.description, entry.tags.join(" ").replace(/-/g, " "), entry.headings.join(" ")].map(stemsOf);
	const own = entry.passages.filter((p) => !p.quoted).map((p) => stemsOf(p.text));
	let about = 0;
	let found = 0;
	for (const t of terms) {
		const n = fields.filter((f) => f.has(t)).length;
		about += FIELD_HIT * n;
		if (n || own.some((s) => s.has(t))) found++;
	}
	if (terms.length > 1 && fields.some((f) => terms.every((t) => f.has(t)))) about += FIELD_HIT * terms.length;
	const spread = own.filter((s) => terms.some((t) => s.has(t))).length;
	return { entry, score: about + spread, about, spread, found };
}

/** The posts that have at least half the terms, best first (newest first
 *  on a tie), down to RELATIVE_CUT of the best. */
function rankArticles(pool: PostEntry[], terms: string[]) {
	if (!terms.length) return [];
	const ranked = pool.map((e) => articleScore(e, terms)).filter((a) => a.score > 0 && a.found >= Math.ceil(terms.length / 2));
	const top = Math.max(0, ...ranked.map((a) => a.score));
	return ranked.filter((a) => a.score >= top * RELATIVE_CUT).sort((a, b) => b.score - a.score || newestFirst(a.entry, b.entry));
}

/** One passage's score: each term in its heading and its text, the spread
 *  of terms, and the terms side by side. */
function passageScore(p: Passage, terms: string[]): { score: number; found: number } {
	const heading = stemsOf(p.heading ?? "");
	const text = words(p.text).map(stem);
	let score = 0;
	let found = 0;
	for (const t of terms) {
		const worth = (heading.has(t) ? HEADING_HIT : 0) + Math.min(2, text.filter((w) => w === t).length);
		if (worth) found++;
		score += worth;
	}
	const pairs = terms.slice(1).filter((t, i) => text.some((w, j) => w === terms[i] && text[j + 1] === t)).length;
	return { score: found ? score + (found - 1) * PASSAGE_SPREAD + pairs * ADJACENT : 0, found };
}

/** A post's own passages (or, with `quoted`, its block quotes) the terms
 *  are in, best first (in the post's order on a tie). */
function rankPassages(e: PostEntry, terms: string[], quoted = false) {
	return e.passages
		.map((passage, index) => ({ entry: e, passage, index, ...passageScore(passage, terms) }))
		.filter((r) => r.score > 0 && !!r.passage.quoted === quoted)
		.sort((a, b) => b.score - a.score || a.index - b.index);
}

/** The sentences of a text: split after . ! ? or … (and a closing quote or
 *  bracket) before a capital, a digit or an opening quote, and at line
 *  breaks. The same cut the index makes passages with (src/lib/chat-posts.ts). */
export const sentencesOf = (text: string) =>
	text
		.split(/(?<=[.!?…]["”’)]?)\s+(?=[A-Z0-9"“‘(\[])|\n+/)
		.map((s) => s.trim())
		.filter(Boolean);

/** The sentence of a text with the most of the terms in it (the first on
 *  a tie), or undefined when none has one. */
export function bestSentence(text: string, terms: string[]): string | undefined {
	let best: { s: string; n: number } | undefined;
	for (const s of sentencesOf(text)) {
		const n = terms.filter((t) => stemsOf(s).has(t)).length;
		if (n > 0 && (!best || n > best.n)) best = { s, n };
	}
	return best?.s;
}

/** Searches the index for a list of posts. With terms: the posts about
 *  them, or whose prose keeps coming back to them (a lone mention is a line
 *  for the writing tool), by relevance or by date. With none ("what did you
 *  write last?"): the newest of the kind. At most `limit` (capped at
 *  MAX_RESULTS). A demo word in the query narrows "any" to demos. Never an
 *  unlisted post. */
export function searchPosts(index: PostEntry[], args: SearchArgs): SearchResult {
	const kind = args.kind === "any" && words(args.query).some((w) => DEMO_WORDS.has(w)) ? "demo" : args.kind;
	const terms = queryTerms(args.query);
	// An unlisted post (about me) is read by writing, never listed.
	const pool = index.filter((e) => !e.unlisted && (kind === "any" || e.kind === kind));
	const limit = Math.max(1, Math.min(MAX_RESULTS, Math.floor(args.limit) || 1));
	if (!terms.length) {
		const hits = [...pool].sort(newestFirst).slice(0, limit).map((entry) => ({ entry, score: 0 }));
		return { terms, kind, sort: "newest", total: pool.length, hits };
	}
	const ranked = rankArticles(pool, terms).filter((a) => a.about > 0 || a.spread >= 2);
	if (args.sort === "newest") ranked.sort((a, b) => newestFirst(a.entry, b.entry));
	const hits = ranked.slice(0, limit).map(({ entry, score }) => {
		const passage = rankPassages(entry, terms)[0]?.passage;
		return { entry, score, ...(passage ? { passage } : {}) };
	});
	return { terms, kind, sort: args.sort, total: pool.length, hits };
}

// WRITING --------------------------------------------------------------------
// The writing tool's reading: one question, two pools the model picks from.
// `articles`: the posts most about it, each whole, its best lines marked.
// `lines`: the passages that speak to it most across every post, each
// labelled whether its post is about the question or mentions it in passing,
// and the best-matching block quote, labelled whose words they are.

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

/** The most articles (a second within half the first's score, a third
 *  within 85%), lines, and best lines marked in an article. A line must
 *  score half the best line. */
const MAX_ARTICLES = 3;
const MAX_LINES = 3;
const LINE_CUT = 0.5;
const MARKED = 3;
/** The most of an article's text a reading carries, in characters: every
 *  post fits whole; a longer one keeps its intro and its best lines'
 *  sections. */
const ARTICLE_TEXT_MAX = 9_000;

/** A section of a post: its heading (none for the intro), anchor and
 *  passages. */
export interface Section {
	heading?: string;
	anchor?: string;
	passages: { passage: Passage; index: number }[];
}

interface ReadArticle {
	entry: PostEntry;
	/** Its relevance to the question (0 for one read with no question). */
	score: number;
	/** True when the question's words are only in its prose, not in what
	 *  it is about: a passing mention. */
	passing: boolean;
	/** Its best passages for the question, best first (indexes into the
	 *  post's passages). */
	best: number[];
	/** Its sections as carried: all of them, or (past ARTICLE_TEXT_MAX) the
	 *  intro and its best lines'; for a passing mention, only its best
	 *  lines'. */
	sections: Section[];
	/** True when some sections were left out. */
	partial: boolean;
}

interface ReadLine {
	entry: PostEntry;
	passage: Passage;
	index: number;
	score: number;
	/** Its best sentence for the question. */
	sentence: string;
	/** Whether its post is about the question, or only mentions it. */
	about: boolean;
	/** Someone else's words the post quotes (a block quote), by whom. Never
	 *  his to quote. */
	by?: string;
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

/** The article as carried (see ReadArticle sections). */
function carried(e: PostEntry, best: number[], passing: boolean): { sections: Section[]; partial: boolean } {
	const all: Section[] = [];
	e.passages.forEach((passage, index) => {
		const last = all.at(-1);
		if (last && last.anchor === passage.anchor) last.passages.push({ passage, index });
		else all.push({ ...(passage.heading ? { heading: passage.heading, anchor: passage.anchor } : {}), passages: [{ passage, index }] });
	});
	const holds = (s: Section) => s.passages.some((p) => best.includes(p.index));
	const size = e.passages.reduce((n, p) => n + p.text.length + 2, 0);
	const sections = passing && best.length ? all.filter(holds) : size <= ARTICLE_TEXT_MAX ? all : all.filter((s, i) => i === 0 || holds(s));
	return { sections, partial: sections.length < all.length };
}

/** Reads the writing for a question: the articles most about it and the
 *  lines that speak to it most. Named posts are read whatever their score;
 *  with no question and no posts, the newest written post. A line inside a
 *  returned article isn't repeated in `lines`: it's marked in the article. */
export function readWriting(index: PostEntry[], args: { question: string; posts: string[] }): WritingResult {
	const terms = writingTerms(args.question);
	const named = [...new Set(args.posts)];
	const unknown = named.filter((s) => !index.some((e) => e.slug === s));
	const ranked = rankArticles(index, terms);
	const about = new Set(ranked.filter((a) => a.about > 0).map((a) => a.entry));
	let chosen: WritingResult["chosen"];
	let picks: { entry: PostEntry; score: number; about: number }[];
	if (named.length > unknown.length) {
		chosen = "named";
		picks = index
			.filter((e) => named.includes(e.slug))
			.map((e) => articleScore(e, terms))
			.sort((a, b) => b.score - a.score)
			.slice(0, MAX_ARTICLES);
	} else if (terms.length) {
		chosen = "search";
		const top = ranked[0]?.score ?? 0;
		// After the first, only posts about it: a passing mention is a line.
		picks = ranked.filter((a, i) => i === 0 || a.about > 0).filter((a, i) => i === 0 || a.score >= top * (i === 1 ? 0.5 : 0.85)).slice(0, MAX_ARTICLES);
	} else {
		chosen = "newest";
		picks = index.filter((e) => e.kind === "txt" && !e.unlisted).sort(newestFirst).slice(0, 1).map((entry) => ({ entry, score: 0, about: 0 }));
	}
	const articles: ReadArticle[] = picks.map(({ entry, score, about }) => {
		const best = rankPassages(entry, terms).slice(0, MARKED).map((r) => r.index);
		const passing = chosen === "search" && !about;
		return { entry, score, passing, best, ...carried(entry, best, passing) };
	});
	if (!terms.length) return { terms, chosen, articles, lines: [], unknown };
	const need = Math.ceil(terms.length / 2);
	const inArticle = (e: PostEntry, i: number) => articles.some((a) => a.entry === e && a.sections.some((s) => s.passages.some((p) => p.index === i)));
	const pool = (quoted: boolean) =>
		index
			.flatMap((e) => rankPassages(e, terms, quoted))
			.filter((r) => r.found >= need)
			.sort((a, b) => b.score - a.score || newestFirst(a.entry, b.entry) || a.index - b.index);
	const own = pool(false);
	const line = (r: (typeof own)[number]): ReadLine => ({ ...r, sentence: bestSentence(r.passage.text, terms) ?? sentencesOf(r.passage.text)[0]!, about: about.has(r.entry) });
	const lines = own
		.filter((r) => r.score >= (own[0]?.score ?? 0) * LINE_CUT)
		.slice(0, MAX_LINES)
		.filter((r) => !inArticle(r.entry, r.index))
		.map(line);
	// And the block quote (someone else's words) that matches best, outside
	// the articles (their text labels it), whose it is.
	const quoted = pool(true).find((r) => !inArticle(r.entry, r.index));
	if (quoted) lines.push({ ...line(quoted), by: quoted.passage.by ?? "someone else" });
	return { terms, chosen, articles, lines, unknown };
}

/** An article as the model reads it: its sections, each a heading line
 *  ("## How it's built", "## Intro" for the opening), its passages a blank
 *  line apart; a best line's passage starts "»1 " (its rank); a block
 *  quote's passage starts "[quoted, by Brace Sproul / LangChain, not Tristan] ". */
export function articleText(a: Pick<ReadArticle, "sections" | "best">, intro = "Intro"): string {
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
