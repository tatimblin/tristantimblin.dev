// Finding a quote's words on the post's page, for the tray (tray.ts) to
// highlight: the same comparison the quote tool made against the post's
// text (worker/src/tools/posts.ts forQuote: curly marks straight, dashes
// plain, case and runs of whitespace ignored), over the page's text nodes.
//
// The page's text comes as segments (a text node each) and the block each
// is in (a paragraph, a list item): a change of block reads as a space, as
// the index joins paragraphs, so "…sessions." and "Install…" in two <p>s
// match "sessions. Install". Pure: tests run it on plain segments; the
// tray walks the DOM for them (`segmentsOf`).

/** One run of the page's text: a text node's value, and which block it's in. */
export interface Segment {
	text: string;
	block: number;
}

/** Where a match starts and ends: a segment and an offset in its text. */
export interface Spot {
	segment: number;
	offset: number;
}

/** One character as quotes are compared: forQuote's folding, char for char
 *  (no length change, so every folded char maps back to one on the page). */
function fold(c: string): string {
	if (/\s/.test(c)) return " ";
	if (c === "‘" || c === "’") return "'";
	if (c === "“" || c === "”") return '"';
	if (c === "–" || c === "—") return "-";
	return c.toLowerCase();
}

/** The quote as it's looked for: folded, the ellipsis marks a long quote's
 *  cut ends carry dropped, whitespace collapsed. */
export function needle(quote: string): string {
	return [...quote.replace(/^[\s…]+|[\s…]+$/g, "")]
		.map(fold)
		.join("")
		.replace(/ +/g, " ");
}

/** The first place the quote's words are in the segments, or null. */
export function locate(segments: Segment[], quote: string): { start: Spot; end: Spot } | null {
	const want = needle(quote);
	if (!want) return null;
	// The folded page text, and where each of its chars came from (null for
	// a space a change of block adds).
	let hay = "";
	const from: (Spot | null)[] = [];
	let block = segments[0]?.block;
	segments.forEach((s, segment) => {
		if (s.block !== block && !hay.endsWith(" ")) {
			hay += " ";
			from.push(null);
		}
		block = s.block;
		[...s.text].forEach((c, offset) => {
			const f = fold(c);
			if (f === " " && (hay.endsWith(" ") || !hay)) return;
			hay += f;
			from.push({ segment, offset });
		});
	});
	const at = hay.indexOf(want);
	if (at < 0) return null;
	let first = at;
	while (first < at + want.length && !from[first]) first++;
	let last = at + want.length - 1;
	while (last > first && !from[last]) last--;
	const start = from[first];
	const end = from[last];
	if (!start || !end) return null;
	return { start, end: { segment: end.segment, offset: end.offset + 1 } };
}

/** The tags whose words aren't on the page as read: struck words (the index
 *  drops them too), and what a screen reader alone hears. */
const SKIP = "del, s, script, style, .ds-visually-hidden, [aria-hidden=true]";
/** The blocks a change of which reads as a space. */
const BLOCKS = "p, li, blockquote, h1, h2, h3, h4, h5, h6, pre, figcaption, td, th, dt, dd, header, div";

/** The text nodes under `root`, as segments, and the nodes themselves. */
export function segmentsOf(root: Node): { segments: Segment[]; nodes: Text[] } {
	const doc = root.ownerDocument ?? (root as Document);
	const walker = doc.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */);
	const segments: Segment[] = [];
	const nodes: Text[] = [];
	const blocks = new Map<Element, number>();
	for (let n = walker.nextNode(); n; n = walker.nextNode()) {
		const parent = n.parentElement;
		if (!parent || parent.closest(SKIP)) continue;
		const block = parent.closest(BLOCKS) ?? parent;
		if (!blocks.has(block)) blocks.set(block, blocks.size);
		segments.push({ text: n.nodeValue ?? "", block: blocks.get(block)! });
		nodes.push(n as Text);
	}
	return { segments, nodes };
}
