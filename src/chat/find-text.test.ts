import { describe, expect, test } from "bun:test";
import { locate, needle } from "./find-text";

const seg = (block: number, text: string) => ({ text, block });

describe("finding a quote on the page", () => {
	test("the needle: folded like forQuote, a long quote's cut ends dropped", () => {
		expect(needle("… It’s  the “line” — here …")).toBe('it\'s the "line" - here');
		// A sentence keeps its full stop.
		expect(needle("It ends here.")).toBe("it ends here.");
	});
	test("across inline elements: the run maps back to each node", () => {
		const s = [seg(0, "It runs as a "), seg(0, "Claude Code"), seg(0, " hooks module and adds more.")];
		expect(locate(s, "a Claude Code hooks module")).toEqual({ start: { segment: 0, offset: 11 }, end: { segment: 2, offset: 13 } });
	});
	test("across two paragraphs: a change of block reads as a space", () => {
		const s = [seg(0, "from any session."), seg(1, "You need Node 22.")];
		expect(locate(s, "any session. You need Node")).toEqual({ start: { segment: 0, offset: 5 }, end: { segment: 1, offset: 13 } });
	});
	test("curly marks and odd spacing on the page still match the quote's straight ones", () => {
		const s = [seg(0, "It doesn’t  add\na workflow")];
		expect(locate(s, "it doesn't add a workflow")).not.toBeNull();
	});
	test("words not there: null", () => {
		expect(locate([seg(0, "something else")], "not on the page")).toBeNull();
		expect(locate([seg(0, "text")], "…")).toBeNull();
	});
});
