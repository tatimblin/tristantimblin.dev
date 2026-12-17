// A quote the model picks must be the post's own words: one unbroken run of
// the author's text, found as written (forQuote's comparison), snapped to
// whole sentences.

import type { Passage, PostEntry } from "@whois/domain/posts";
import { words } from "./posts";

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
function quoteIndex(text: string): { norm: string; at: number[] } {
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
const QUOTE_MIN_WORDS = 5;
/** The longest a snapped quote may be; past it, the exact run is kept. */
export const QUOTE_MAX = 420;

type QuoteMatch =
	| { ok: true; passage: Passage; index: number; text: string; next?: string }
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
		const all = sentenceSpans(p.text);
		const spans = all.filter(([s, t]) => t > start && s < end);
		const from = spans[0]?.[0] ?? start;
		const to = spans.at(-1)?.[1] ?? end;
		let text = p.text.slice(from, to);
		const flat = (t: string) => t.replace(/\s*\n\s*/g, " ").trim();
		if (text.length > QUOTE_MAX) {
			text = `${start > from ? "… " : ""}${p.text.slice(start, end).trim()}${end < to ? " …" : ""}`;
			return { ok: true, passage: p, index: i, text: flat(text) };
		}
		// The sentence after the line, in the same passage, so the line reads
		// in place; none at the passage's end or past a long one.
		const after = all.find(([s]) => s >= to);
		const next = after && flat(p.text.slice(after[0], after[1]));
		return { ok: true, passage: p, index: i, text: flat(text), ...(next && next.length <= QUOTE_MAX ? { next } : {}) };
	}
	if (other) return { ok: false, reason: `those are ${other.by ?? "someone else"}'s words, quoted in the post, not Tristan's. Quote his own words.` };
	const elsewhere = index?.find((x) => x !== e && x.passages.some((p) => !p.quoted && quoteIndex(p.text).norm.includes(q)));
	if (elsewhere) return { ok: false, reason: `those words are in "${elsewhere.title}" (${elsewhere.slug}), not "${e.title}". Attribute them to the post they're from.` };
	return { ok: false, reason: `those words aren't in "${e.title}" as written. Copy one run of its text exactly.` };
}
