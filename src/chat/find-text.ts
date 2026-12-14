// Finding a quote's words on the post's page, for the sheet (article.ts) to
// highlight: the same comparison the quote tool made against the post's
// text (worker/src/sources/posts-quote.ts forQuote: curly marks straight, dashes
// plain, case and runs of whitespace ignored), over the page's text nodes.
//
// The page's text comes as segments (a text node each) and the block each
// is in (a paragraph, a list item): a change of block reads as a space, as
// the index joins paragraphs, so "…sessions." and "Install…" in two <p>s
// match "sessions. Install". Soft hyphens and zero-width marks on the page
// are skipped, three dots read as an ellipsis, and a quote cut in the middle
// ("one … two") is found piece by piece when it isn't found whole. Pure:
// tests run it on plain segments; the sheet walks the DOM for them
// (`segmentsOf`) and wraps what's found (`markRange`).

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

/** One character as quotes are compared: forQuote's folding, and an
 *  ellipsis as its three dots (every unit of what it folds to maps back to
 *  the one character on the page). */
function fold(c: string): string {
	if (/\s/.test(c)) return " ";
	if (c === "‘" || c === "’") return "'";
	if (c === "“" || c === "”") return '"';
	if (c === "–" || c === "—") return "-";
	if (c === "…") return "...";
	return c.toLowerCase();
}

/** Marks that take no room on the page: a soft hyphen, the zero-widths. */
const INVISIBLE = /[\u00AD\u200B-\u200D\u2060\uFEFF]/;

/** The quote as it's looked for: folded, the ellipsis marks a long quote's
 *  cut ends carry dropped, whitespace collapsed. */
export function needle(quote: string): string {
	return [...quote.replace(/^(?:\s|…|\.\.\.)+|(?:\s|…|\.\.\.)+$/g, "")]
		.filter((c) => !INVISIBLE.test(c))
		.map(fold)
		.join("")
		.replace(/ +/g, " ");
}

/** The shortest piece of a cut quote worth looking for on its own: shorter
 *  ones ("and the") would land anywhere. */
const MIN_PIECE = 12;

/** Every place the quote is: the whole of it, or else each piece of a quote
 *  cut in the middle ("one … two") that's long enough to be its own. Empty
 *  when none is on the page. */
export function locateAll(segments: Segment[], quote: string): { start: Spot; end: Spot }[] {
	const whole = locate(segments, quote);
	if (whole) return [whole];
	const pieces = quote.replace(/\.\.\./g, "…").split("…");
	if (pieces.length < 2) return [];
	return pieces.flatMap((piece) => {
		if (needle(piece).length < MIN_PIECE) return [];
		const at = locate(segments, piece);
		return at ? [at] : [];
	});
}

/** The first place the quote's words are in the segments, or null. */
export function locate(segments: Segment[], quote: string): { start: Spot; end: Spot } | null {
	const want = needle(quote);
	if (!want) return null;
	// The folded page text, and where each of its chars came from (null for
	// a space a change of block adds).
	let hay = "";
	const from: ((Spot & { size: number }) | null)[] = [];
	let block = segments[0]?.block;
	segments.forEach((s, segment) => {
		if (s.block !== block && !hay.endsWith(" ")) {
			hay += " ";
			from.push(null);
		}
		block = s.block;
		// Offsets are UTF-16 units, as a Range's are.
		let offset = 0;
		for (const c of s.text) {
			const at = offset;
			offset += c.length;
			if (INVISIBLE.test(c)) continue;
			const f = fold(c);
			if (f === " " && (hay.endsWith(" ") || !hay)) continue;
			hay += f;
			for (let u = 0; u < f.length; u++) from.push({ segment, offset: at, size: c.length });
		}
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
	return { start: { segment: start.segment, offset: start.offset }, end: { segment: end.segment, offset: end.offset + end.size } };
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

/** Wraps a found run in <mark>s, one per text node it touches (a run can
 *  cross a link or an <em>, so no single element can hold it), each marked
 *  `data-chat-quote`. A <mark> rather than a CSS Custom Highlight: it's
 *  styled by the page's own stylesheet in every engine, read out as
 *  highlighted, and tests can read its text. Returns the marks, first first. */
export function markRange(nodes: Text[], at: { start: Spot; end: Spot }): HTMLElement[] {
	const marks: HTMLElement[] = [];
	for (let i = at.start.segment; i <= at.end.segment; i++) {
		let node = nodes[i]!;
		const from = i === at.start.segment ? at.start.offset : 0;
		const to = i === at.end.segment ? at.end.offset : node.length;
		if (to <= from || !node.parentNode) continue;
		if (from > 0) node = node.splitText(from);
		if (to - from < node.length) node.splitText(to - from);
		const mark = node.ownerDocument.createElement("mark");
		mark.dataset.chatQuote = "";
		node.parentNode!.insertBefore(mark, node);
		mark.append(node);
		marks.push(mark);
	}
	return marks;
}
