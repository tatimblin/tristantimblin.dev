import { expect, test } from "bun:test";
import { sentences } from "./sentences";

/** Feeds `s` in pieces of `n` characters; returns every sentence, the last
 *  one from rest(). */
const split = (s: string, n = 3) => {
	const b = sentences();
	const out: string[] = [];
	for (let i = 0; i < s.length; i += n) out.push(...b.push(s.slice(i, i + n)));
	const rest = b.rest();
	return rest ? [...out, rest] : out;
};

test("a sentence comes out once the space after its full stop does", () => {
	const b = sentences();
	expect(b.push("I rode 40 miles.")).toEqual([]);
	expect(b.push(" Then")).toEqual(["I rode 40 miles."]);
	expect(b.push(" I stopped!")).toEqual([]);
	expect(b.rest()).toBe("Then I stopped!");
	expect(b.rest()).toBe("");
});

test("whatever the pieces, the same sentences", () => {
	const s = 'I\'ve ridden 1,727.6 miles. Is that far? "Yes." (Mostly.) Done';
	const want = ["I've ridden 1,727.6 miles.", "Is that far?", '"Yes."', "(Mostly.)", "Done"];
	for (const n of [1, 2, 5, 100]) expect(split(s, n)).toEqual(want);
});

test("a full stop in a number or after an abbreviation doesn't end one", () => {
	expect(split("Most on Dec. 10 with 4.7 miles. Next, e.g. Nov. 3 too.")).toEqual(["Most on Dec. 10 with 4.7 miles.", "Next, e.g. Nov. 3 too."]);
});

test("a line break ends one; blank lines and spaces are dropped", () => {
	expect(split("First line\n\nSecond.  \n")).toEqual(["First line", "Second."]);
});
