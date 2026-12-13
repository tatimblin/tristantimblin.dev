import { describe, expect, test } from "bun:test";
import { locate, locateAll, needle } from "./find-text";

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

describe("finding a quote the page sets a little differently", () => {
	test("soft hyphens and zero-width marks on the page are skipped", () => {
		const s = [seg(0, "a net­working layer be​tween sessions")];
		expect(locate(s, "a networking layer between sessions")).toEqual({ start: { segment: 0, offset: 0 }, end: { segment: 0, offset: 37 } });
	});
	test("an ellipsis on either side matches three dots on the other", () => {
		expect(locate([seg(0, "wait for it... then go")], "wait for it… then go")).not.toBeNull();
		expect(locate([seg(0, "wait for it… then go")], "wait for it... then go")).toEqual({ start: { segment: 0, offset: 0 }, end: { segment: 0, offset: 20 } });
	});
	test("offsets count UTF-16 units, as a Range does", () => {
		const s = [seg(0, "🚲 rode far today")];
		expect(locate(s, "rode far")).toEqual({ start: { segment: 0, offset: 3 }, end: { segment: 0, offset: 11 } });
	});
	test("a quote cut in the middle is found piece by piece", () => {
		const s = [seg(0, "The first half of the thought. Some words between. And the second half of it.")];
		expect(locateAll(s, "The first half of the thought … the second half of it.")).toHaveLength(2);
		expect(locateAll(s, "The first half of the thought. Some words")).toHaveLength(1);
		expect(locateAll(s, "nowhere on this page … at all, not even close")).toEqual([]);
	});
});
