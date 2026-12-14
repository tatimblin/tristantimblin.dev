// Splits a model's streaming words into sentences, so each can be checked
// (ai/grounding.ts) before it's shown: words go in as they stream, whole
// sentences come out. A sentence ends at ".", "!" or "?" (and any closing
// quote or bracket) followed by a space, or at a line break; the last one
// ends when the words do. A full stop inside a number ("1,727.6") or after
// an abbreviation ("Dec. 5", "e.g.") doesn't end one.

/** Words whose full stop isn't a sentence's end. */
const ABBREVIATION = /(?:^|[\s(])(?:jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun|mr|mrs|ms|dr|st|ave|vs|etc|approx|e\.g|i\.e)\.$/i;

/** An end of sentence: the mark, any closers, then the space after it. */
const END = /[.!?]+["'”’)\]]*(?=\s)|\n/g;

export function sentences() {
	let buf = "";
	/** The sentences complete so far, taken off the buffer. */
	const take = (): string[] => {
		const out: string[] = [];
		let from = 0;
		END.lastIndex = 0;
		for (let m = END.exec(buf); m; m = END.exec(buf)) {
			const end = m.index + m[0].length;
			const s = buf.slice(from, end).trim();
			// "Dec." with more to come: not an end.
			if (m[0] !== "\n" && ABBREVIATION.test(buf.slice(from, end))) continue;
			if (s) out.push(s);
			from = end;
		}
		buf = buf.slice(from);
		return out;
	};
	return {
		/** Adds streamed words; returns the sentences they completed. */
		push(delta: string): string[] {
			buf += delta;
			return take();
		},
		/** What's left once the words stop: the last sentence, if any. */
		rest(): string {
			const s = buf.trim();
			buf = "";
			return s;
		},
	};
}
