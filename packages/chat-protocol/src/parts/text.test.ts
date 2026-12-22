import { describe, expect, test } from "bun:test";
import { FIXTURES, VARIANTS } from "../cards/fixtures";
import { card, CARDS } from "../cards";
import { noted } from "./figure";
import { frameText } from "./text";
import { trackCard } from "./track";
import { UPGRADE } from "./upgrade";

const fixtures: Record<string, Record<string, unknown>> = FIXTURES;
const variants: Record<string, Record<string, unknown>> = VARIANTS;

/** The old kinds' fixtures whose text an upgraded card says differently,
 *  and why. Every other fixture's is the same, word for word; the
 *  snapshot pins each of these two ways. */
const ALLOWED: Record<string, string> = {
	"list@1 full": "rows join with '; ' (entries@1's), not ', '",
	"list@1 codeProjects": "rows join with '; ', and a row's link is said (entries@1's rule)",
	"wrapped@1 full": "the ranked lists as rows ('01 Mitski: 40 plays'), not '1. Mitski (40 plays)'",
	"series@1 full": "no headline: 'title: line', not 'title. line'",
	"series@1 minimal": "no headline: as full",
	"series@1 oneLift": "no headline: as full",
	"body@1 minimal": "no headline: 'title: words', not 'title. words'",
	"body@1 session": "no headline: as minimal",
	"body@1 usual": "no headline: as minimal",
	"film@1 full": "a row under the header ('Nov 21, 2026', the genre, the IMDb link), not 'film: seen Saturday, November 21, 2026'",
	"film@1 minimal": "as full",
};

describe("text parity: an upgraded card says what its old kind said", () => {
	const differs: Record<string, { old: string; card: string }> = {};
	for (const [key, upgrade] of UPGRADE) {
		const kind = CARDS.get(key)!;
		for (const [name, raw] of Object.entries({ ...fixtures[key], ...variants[key] })) {
			const id = `${key} ${name}`;
			test(id, () => {
				const data = kind.schema.parse(raw);
				const old = kind.text(data);
				const card = frameText(upgrade(data));
				if (ALLOWED[id]) {
					expect(card, `${id} is allowed to differ, and does`).not.toBe(old);
					differs[id] = { old, card };
				} else expect(card).toBe(old);
			});
		}
	}
	test("the allowed differences, each listed and pinned", () => {
		expect(Object.keys(differs).sort()).toEqual(Object.keys(ALLOWED).sort());
		expect(differs).toMatchSnapshot();
	});
});

describe("frameText", () => {
	const figure = { type: "figure" as const, display: "3", unit: "rides" };
	test("one source: the title, its parts' words, then the caption's lines", () => {
		expect(frameText({ title: "t", parts: [figure, { type: "rows", rows: [{ title: "a", value: "1" }] }], caption: ["x", "y"] })).toBe("t: 3 rides. a: 1. x. y");
	});
	test("sources mixed: the title, then a line a part, its source first", () => {
		const mixed = frameText({ title: "rides + gym", parts: [{ ...figure, source: "rides" }, { type: "figure", source: "lifting", display: "4", unit: "days" }] });
		expect(mixed).toBe("rides + gym\nrides: 3 rides\nlifting: 4 days");
	});
	test("a row with a poster says its words, not its picture", () => {
		const row = { title: "Hamnet", lead: "Nov 17, 2026", detail: "Drama", media: { src: "https://image.tmdb.org/t/p/w185/x.jpg", ratio: 2 / 3 } as const };
		expect(frameText({ title: "AMC · seen", parts: [{ type: "rows", form: "images", rows: [row] }] })).toBe("AMC · seen: Hamnet (Nov 17, 2026, Drama)");
	});
});

test("trackCard's text is its frame's, without the frame's text for every part", () => {
	for (const d of [FIXTURES["track@1"].full, FIXTURES["track@1"].minimal]) {
		const w = trackCard(CARDS.get("track@1")!.schema.parse(d) as never);
		expect(w.text).toBe(frameText(w.data as never));
		expect(CARDS.get("card@1")!.schema.safeParse(w.data).success).toBe(true);
	}
});

test("noted's text is its frame's", () => {
	const w = noted(card.make({ title: "GitHub · new release", parts: [{ type: "figure", display: "v1.2.0", unit: "chat", stats: [{ label: "language", value: "Go" }], note: "released just now" }] }), "released 2 hours ago");
	expect(w.text).toBe(frameText(w.data as never));
});
