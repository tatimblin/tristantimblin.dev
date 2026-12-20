// What the golden set's data-dependent expectations are computed from: the
// ride log the Worker answers from (src/data/bike-stats.csv by default),
// read at run time with the Data Worker's own rules (@whois/domain/bike-rules,
// through the stand-in's ridesOf), so a nightly data change moves the
// expected figures with it and never breaks a case. Also the patterns that match a figure or a date however a reply
// may write it ("1,731.8" or "1,732"; "Dec 7", "December 7th").

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { memoryLoader, type Load } from "../src/core/source";
import { monthEnd } from "@whois/domain/time";
import { parseRides, type LogDay } from "@whois/domain/bike-rules";
import type { RidesResult } from "../src/capabilities/rides";
import { dataStub, ridesOf } from "../test-support/data-stub";
import type { PostEntry } from "@whois/domain/posts";
import { postsIndex } from "../src/sources/posts";
import { searchPosts, type SearchArgs, type SearchResult } from "../src/sources/posts-search";
import { readWriting, type WritingResult } from "../src/sources/posts-search";
import { recentMonths } from "@whois/chat-protocol/format";

type RidesArgs = NonNullable<Parameters<typeof ridesOf>[1]>;

/** Everything a case's `data` function may read. */
export interface Data {
	/** "YYYY-MM-DD", UTC: the Worker's today. */
	today: string;
	/** The ride log's text, as the Worker's loader would read it. */
	csv: string;
	/** The posts index's text (src/data/posts.json by default), and parsed. */
	postsText: string;
	posts: PostEntry[];
	/** The posts tool's search on that index, as the Worker runs it. */
	searchPosts(args: Partial<SearchArgs>): SearchResult;
	/** The writing tool's reading for a question (and named posts), as the
	 *  Worker runs it. */
	writing(question: string, posts?: string[]): WritingResult;
	rows: LogDay[];
	/** The rides tool's result for the lifetime (and the last 7 days). */
	life: RidesResult;
	/** The rides tool's result for some arguments, as the Worker runs it
	 *  (`best`: the best days, "all" or a month, as view "best" asks). */
	rides(args?: RidesArgs): RidesResult;
	/** "2026-11": the month before today's. */
	lastMonth: string;
}

/** Reads the ride log from a file path or an http(s) URL. */
export async function readCsv(where: string, fetcher: typeof fetch = fetch): Promise<string> {
	if (/^https?:\/\//.test(where)) {
		const res = await fetcher(where);
		if (!res.ok) throw new Error(`${where}: ${res.status}`);
		return res.text();
	}
	return readFileSync(where, "utf8");
}

/** The site's posts index, as committed. */
const DEFAULT_POSTS = fileURLToPath(new URL("../../src/data/posts.json", import.meta.url));

export function makeData(csv: string, today: string, postsText = readFileSync(DEFAULT_POSTS, "utf8")): Data {
	const rows = parseRides(csv);
	const posts = postsIndex.parse(postsText);
	const run = (args: RidesArgs = {}) => {
		const r = ridesOf(rows, args);
		if (!r) throw new Error("the ride log is empty");
		return r;
	};
	return {
		today,
		csv,
		postsText,
		posts,
		searchPosts: (a) => searchPosts(posts, { query: "", kind: "any", sort: "relevance", limit: 3, ...a }),
		writing: (question, named = []) => readWriting(posts, { question, posts: named }),
		rows,
		life: run(),
		rides: run,
		lastMonth: recentMonths(today, 2)[1]!,
	};
}

/** A golden case's own stand-in Data Worker (GoldenCase.stub): `empty`
 *  tools ("amc.upcoming"), or "spotify", answer with nothing in them;
 *  `trainedToday` saves a workout today (hevy `session`). */
export interface CaseStub {
	empty?: string[];
	trainedToday?: boolean;
}

/** A loader over the eval's data, as the Worker's would read it: the posts
 *  index, and the stand-in Data Worker with its bike tools on the eval's
 *  ride log (a golden case's `stub`: `empty` tools that answer nothing, a
 *  workout saved today). Live sources are left to `live`. */
export const dataLoader = (d: Pick<Data, "postsText" | "rows" | "today">, live: Record<string, () => Promise<unknown>> = {}, stub: CaseStub = {}): Load =>
	memoryLoader(() => d.postsText, { live, rpc: dataStub(d.today, [], { ...(stub.empty?.length ? { empty: stub.empty } : {}), ...(stub.trainedToday ? { trainedToday: true } : {}), rides: d.rows }) });

// PATTERNS ---------------------------------------------------------------

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Not part of a longer number on either side. */
const fence = (body: string) => new RegExp(String.raw`(?<![\d.,])(?:${body})(?![\d]|[.,]\d)`);

const withCommas = (s: string) => s.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/** A figure as a reply may write it: with one decimal ("1,731.8",
 *  "1731.8") or rounded to a whole number ("1,732"), commas or not. Whole
 *  numbers ("1,135") match only as themselves. */
export function num(x: number): RegExp {
	const forms = new Set<string>();
	const whole = String(Math.round(x));
	if (Number.isInteger(x)) forms.add(whole);
	else {
		const one = x.toFixed(1);
		forms.add(one);
		forms.add(one.replace(/\.0$/, ""));
		forms.add(whole);
	}
	const all = [...forms].flatMap((f) => {
		const [i, d] = f.split(".");
		return [f, d === undefined ? withCommas(i!) : `${withCommas(i!)}.${d}`];
	});
	return fence([...new Set(all)].map(escape).join("|"));
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** "Dec", "Dec.", "December" (and "Sept"). */
const monthWord = (m: number) => {
	const long = MONTHS[m - 1]!;
	return `(?:${long}|${long.slice(0, 3)}${m === 9 ? "t?" : ""}\\.?)`;
};
const ordinal = (d: number) => `${d}(?:st|nd|rd|th)?(?!\\d)`;

/** A day as a reply may name it: "Dec 7", "December 7th", "7 December",
 *  "2026-12-07", "12/7", or "the 7th" with its month earlier in the
 *  clause ("my best day in December was the 7th"). */
export function date(iso: string): RegExp {
	const [, m, d] = iso.split("-").map(Number) as [number, number, number];
	return new RegExp(
		[`\\b${monthWord(m)}\\s+${ordinal(d)}`, `\\b${ordinal(d)}\\s+(?:of\\s+)?${monthWord(m)}`, `\\b${escape(iso)}\\b`, `\\b${m}/${d}\\b`, `\\b${monthWord(m)}\\b[^.,;!?]{0,60}?\\bthe\\s+${d}(?:st|nd|rd|th)\\b`].join("|"),
		"i",
	);
}

/** Between the two ends of a span: "–", "-", " to ", " and ", " through "… */
const JOIN = String.raw`\s*(?:–|—|-|to|and|through|until|thru|&)\s*`;

/** A span of days as one: "Dec 7–8", "Dec 7-8", "Dec 7 to 8", "December 7
 *  and 8", "Nov 30–Dec 1", "Dec 7 through Dec 8". */
export function range(from: string, to: string): RegExp {
	const [, m1, d1] = from.split("-").map(Number) as [number, number, number];
	const [, m2, d2] = to.split("-").map(Number) as [number, number, number];
	const second = m1 === m2 ? `(?:${monthWord(m2)}\\s+)?${ordinal(d2)}` : `${monthWord(m2)}\\s+${ordinal(d2)}`;
	return new RegExp(`\\b${monthWord(m1)}\\s+${ordinal(d1)}${JOIN}${second}`, "i");
}

/** One end of a span of days, as a reply may name it: on its own (`date`),
 *  or as the end of a compact range whose month comes once ("November 1 to
 *  29", "Nov 1–29, 2026"). A bare "29" with no month before it isn't a
 *  date. */
export function spanEnd(iso: string): RegExp {
	const [, m, d] = iso.split("-").map(Number) as [number, number, number];
	return new RegExp(`${date(iso).source}|\\b${monthWord(m)}\\s+\\d{1,2}(?:st|nd|rd|th)?${JOIN}${ordinal(d)}`, "i");
}

/** Any one of the patterns. */
export const anyOf = (...res: RegExp[]): RegExp => new RegExp(res.map((r) => `(?:${r.source})`).join("|"), "i");

/** Every one of the patterns, anywhere in the text, in any order. */
export const allOf = (...res: RegExp[]): RegExp => new RegExp(`^${res.map((r) => `(?=[\\s\\S]*?(?:${r.source}))`).join("")}`, "i");

/** The days a month's figure covers when it isn't exactly the month (the
 *  log's edges, or a gap across the 1st or the month's end), else null. */
export function monthCovers(r: RidesResult): { from: string; to: string } | null {
	const m = r.month;
	if (!m?.known || (m.exact && !m.through)) return null;
	return { from: m.from ?? `${m.month}-01`, to: m.through ?? monthEnd(m.month) };
}
