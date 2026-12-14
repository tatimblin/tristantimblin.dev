// The writing tool's reading: one question, two pools the model picks from.
// `articles`: the posts most about it, best first (rankArticles), each whole,
// with its best lines marked. `lines`: the passages that speak to it most,
// across every post whatever it's about, each with its post and whether
// that post is about the question or only mentions it in passing.

import { articleScore, bestSentence, corpus, idf, passageScore, rankArticles, rankPassages, sentencesOf } from "./posts-search";
import type { Passage, PostEntry } from "@whois/domain/posts";
import { DEMO_WORDS, newestFirst, STOP, stem, words } from "./posts";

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
