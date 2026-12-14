// What one kind does that the others don't: the text it writes for the
// cases its fixtures don't reach, and the limits its own schema sets. The
// rules every kind keeps are in conformance.test.ts.

import { describe, expect, test } from "bun:test";
import { CARDS, cardKind, film, list, quoteLine, stat, tally } from ".";
import { FIXTURES } from "./fixtures";
import type { StatData } from "./stat";
import type { TallyData } from "./tally";

const SONG: StatData = {
	name: "music",
	title: "spotify · now playing",
	display: "New Slang",
	caption: "The Shins · Oh, Inverted World",
	href: "https://open.spotify.com/track/abc",
};
const GYM_WEEK = tally.schema.parse(FIXTURES["tally@1"].full);
const RIDES_MONTH: TallyData = {
	name: "biking",
	title: "bay wheels · November 2026, a title long enough to be cut at forty columns",
	metric: "rides",
	value: 1,
	display: "1",
	unit: { one: "ride", other: "rides" },
	window: { label: "November 2026", from: "2026-11-01", to: "2026-11-30", through: "2026-11-30", rolling: false, partial: false },
	exact: false,
	compare: { label: "October 2026", value: 4, display: "4", delta: -3 },
	caption: "covers Nov 1 – Nov 29: gaps in my log",
};

test("the registry: every kind by kind@v", () => {
	expect([...CARDS.keys()]).toEqual(["stat@1", "list@1", "quote@2", "tally@1", "film@1"]);
	expect(cardKind("stat", 1)).toBe(stat);
	expect(cardKind("quote", 1)).toBeUndefined();
	expect(cardKind("stat", 2)).toBeUndefined();
});

describe("stat@1", () => {
	const ok = (d: unknown) => stat.schema.safeParse(d).success;
	test("text: the caption without figures", () => {
		expect(stat.text(SONG)).toBe("spotify · now playing: New Slang (The Shins · Oh, Inverted World)");
	});
	test("rejects what it can't draw", () => {
		expect(ok(SONG)).toBe(true);
		expect(ok({ ...SONG, href: "http://open.spotify.com/x" })).toBe(false);
		expect(ok({ ...SONG, display: 5 })).toBe(false);
		expect(ok({ ...SONG, value: "5" })).toBe(false);
		expect(ok({ ...SONG, items: Array(5).fill({ label: "a", value: "b" }) })).toBe(false);
	});
});

describe("list@1", () => {
	const ok = (d: unknown) => list.schema.safeParse(d).success;
	test("text: rows with only a label", () => {
		const posts = {
			title: "recent posts",
			items: [
				{ label: "No honey, we have a dashboard at home", href: "https://tristantimblin.dev/txt/no-honey-we-have-a-dashboard-at-home/" },
				{ label: "A halftone for the hero", href: "https://tristantimblin.dev/txt/halftone/" },
			],
		};
		expect(list.text(posts)).toBe("recent posts: No honey, we have a dashboard at home, A halftone for the hero");
	});
	test("rejects what it can't draw", () => {
		expect(ok({ title: "t", items: Array(21).fill({ label: "a" }) })).toBe(false);
		expect(ok({ title: "t", items: [{ value: "1" }] })).toBe(false);
		expect(ok({ title: "t", items: [{ label: "a", href: "http://x.y" }] })).toBe(false);
	});
});

describe("quote@2", () => {
	const ok = (d: unknown) => quoteLine.schema.safeParse(d).success;
	const LINE = FIXTURES["quote@2"].full;
	test("rejects a slug or anchor that isn't one", () => {
		expect(ok({ ...LINE, slug: "../etc" })).toBe(false);
		expect(ok({ ...LINE, anchor: "a b" })).toBe(false);
	});
});

describe("tally@1", () => {
	test("text: the comparison, not exact, the caption", () => {
		expect(tally.text(RIDES_MONTH)).toBe(
			"bay wheels · November 2026, a title long enough to be cut at forty columns: 1 ride (Nov 1 – Nov 30, not exact). October 2026: 4 (3 fewer). covers Nov 1 – Nov 29: gaps in my log",
		);
	});
	test("rejects what it can't draw", () => {
		for (const bad of [
			{ ...GYM_WEEK, value: -1 },
			{ ...GYM_WEEK, display: "" },
			{ ...GYM_WEEK, window: { ...GYM_WEEK.window, from: "Dec 7" } },
			{ ...GYM_WEEK, items: [1, 2, 3, 4, 5].map((n) => ({ label: `x${n}`, value: "1" })) },
			{ ...GYM_WEEK, href: "http://example.com" },
		])
			expect(tally.schema.safeParse(bad).success).toBe(false);
	});
});

describe("film@1", () => {
	const FILM_SEEN = FIXTURES["film@1"].full;
	test("rejects a date that isn't ISO, another when, an empty header or film", () => {
		for (const bad of [{ ...FILM_SEEN, date: "Nov 21" }, { ...FILM_SEEN, when: "soon" }, { ...FILM_SEEN, title: "" }, { ...FILM_SEEN, film: "" }])
			expect(film.schema.safeParse(bad).success).toBe(false);
	});
});
