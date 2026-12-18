// What one kind does that the others don't: the text it writes for the
// cases its fixtures don't reach, and the limits its own schema sets. The
// rules every kind keeps are in conformance.test.ts.

import { describe, expect, test } from "bun:test";
import * as z from "zod/mini";
import { body, calendar, CARDS, cardKind, film, list, quote, series, stat, tally, track, wrapped, writing } from ".";
import { figureLabel, lineEnds, liveLine } from "./body";
import { calendarRows, calendarWords, cellOpacity, legendLine } from "./calendar";
import { FIXTURES, VARIANTS } from "./fixtures";
import { lineChange, seriesWords } from "./series";
import { albumArt, historyLine, isAlbumArt, ordinal } from "./track";
import { wrappedLines, wrappedLists } from "./wrapped";
import type { StatData } from "./stat";
import { tallyFigures, tallyWindow, type TallyData } from "./tally";

const SONG: StatData = {
	name: "music",
	title: "spotify · now playing",
	display: "New Slang",
	caption: "The Shins · Oh, Inverted World",
	href: "https://open.spotify.com/track/abc",
};
const GYM_WEEK = tally.schema.parse(FIXTURES["tally@1"].full);
const RIDES_MONTH: TallyData = {
	name: "bike",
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
	for (const [key, card] of CARDS) expect(key).toBe(`${card.kind}@${card.v}`);
	expect(cardKind("stat", 1)).toBe(stat);
	expect(cardKind("quote", 1)).toBeUndefined();
	expect(cardKind("stat", 2)).toBeUndefined();
});

describe("stat@1", () => {
	const ok = (d: unknown) => stat.schema.safeParse(d).success;
	test("every variant parses", () => {
		for (const d of Object.values(VARIANTS["stat@1"])) expect(ok(d)).toBe(true);
	});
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
	test("every variant parses", () => {
		for (const d of Object.values(VARIANTS["list@1"])) expect(ok(d)).toBe(true);
	});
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
	const ok = (d: unknown) => quote.schema.safeParse(d).success;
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
	test("parses each variant", () => {
		for (const d of Object.values(VARIANTS["tally@1"])) expect(tally.schema.safeParse(d).success).toBe(true);
	});
	test("the window line: so far, rolling, not exact; a span across years says them", () => {
		expect(tallyWindow(GYM_WEEK)).toBe("Dec 7 – Dec 13, through Dec 11");
		expect(tallyWindow(tally.schema.parse(VARIANTS["tally@1"].code30))).toBe("Nov 18 – Dec 17, rolling");
		expect(tallyWindow(RIDES_MONTH)).toBe("Nov 1 – Nov 30, not exact");
		expect(tallyWindow(tally.schema.parse(VARIANTS["tally@1"].softballRecord))).toBe("Jun 7, 2022 – Dec 15, 2026");
		expect(tallyWindow({ ...RIDES_MONTH, metric: "rides out", exact: true })).toBe("rides out · Nov 1 – Nov 30");
	});
	test("the figures: the target, the comparison and its delta, then the items", () => {
		expect(tallyFigures(GYM_WEEK)).toEqual([{ label: "planned so far", value: "4" }, ...GYM_WEEK.items!]);
		expect(tallyFigures(VARIANTS["tally@1"].code30)).toEqual([
			{ label: "the 30 days before", value: "204 (35 fewer)" },
			{ label: "active days", value: "21" },
		]);
		expect(tallyFigures({})).toEqual([]);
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

describe("track@1's cover", () => {
	const A = "https://i.scdn.co/image/ab67616d00001e02aa";
	test("only https on Spotify's image CDN", () => {
		expect([A, "https://mosaic.scdn.co/640/x", "https://image-cdn-ak.spotifycdn.com/image/x"].every(isAlbumArt)).toBe(true);
		for (const u of ["http://i.scdn.co/image/x", "https://evil.com/i.scdn.co.png", "https://i.scdn.co.evil.com/x", "https://u:p@i.scdn.co/x", "https://i.scdn.co:8443/x", "javascript:alert(1)", 7])
			expect(isAlbumArt(u)).toBe(false);
	});
	test("the smallest cover 128 wide or more, else the largest, else `cover`", () => {
		const covers = [
			{ url: "https://i.scdn.co/image/640", width: 640 },
			{ url: "https://i.scdn.co/image/64", width: 64 },
			{ url: "https://i.scdn.co/image/300", width: 300 },
			{ url: "https://evil.com/200", width: 200 },
		];
		expect(albumArt(A, covers)).toBe("https://i.scdn.co/image/300");
		expect(albumArt(A, covers.slice(1, 2))).toBe("https://i.scdn.co/image/64");
		expect(albumArt(A, "nope")).toBe(A);
		expect(albumArt("https://evil.com/x")).toBeUndefined();
	});
});

describe("track@1's history line", () => {
	const SONG = FIXTURES["track@1"].full;
	test("one line: the play as an ordinal, the month first heard, the artist's rank", () => {
		expect(["1", "2", "3", "4", "11", "12", "13", "21", "42", "111", "214"].map((n) => ordinal(Number(n)))).toEqual(["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "42nd", "111th", "214th"]);
		expect(historyLine({ plays: 42 })).toBe("42nd play");
		expect(historyLine({ plays: 214, firstHeard: "2021-03-04", artistRank: 1, year: 2026 })).toBe("214th play · first heard Mar 2021 · #1 artist in 2026");
		// While the history starts this year: no first-heard day, and what it counts from.
		expect(historyLine({ plays: 2, firstHeard: "2026-12-12", artistRank: 3, year: 2026, since: "2026-12-12" })).toBe("2nd play · #3 artist · since Dec 12, 2026");
	});
	test("an old tab ignores it: zod/mini's object strips a key it doesn't know", () => {
		const { history: _, ...before } = SONG;
		const oldTrackData = z.object(Object.fromEntries(Object.entries(track.schema.def.shape).filter(([k]) => k !== "history")));
		expect(oldTrackData.parse(SONG)).toEqual(before);
		expect(track.schema.parse({ ...SONG, future: { x: 1 } })).toEqual(SONG);
	});
	test("rejects a history it can't draw", () => {
		const ok = (h: unknown) => track.schema.safeParse({ ...SONG, history: h }).success;
		expect(ok({ plays: 0 })).toBe(false);
		expect(ok({ plays: 1.5 })).toBe(false);
		expect(ok({ plays: 3, firstHeard: "March 2021" })).toBe(false);
		expect(ok({ plays: 3, artistRank: 0 })).toBe(false);
	});
});

describe("wrapped@1", () => {
	const ok = (d: unknown) => wrapped.schema.safeParse(d).success;
	const YEAR = FIXTURES["wrapped@1"].full;
	test("rejects what it can't draw", () => {
		expect(ok({ ...YEAR, artists: [...YEAR.artists, { name: "a sixth", plays: 1 }] })).toBe(false);
		expect(ok({ ...YEAR, tracks: [{ name: "", plays: 1 }] })).toBe(false);
		expect(ok({ ...YEAR, lateNight: 1.2 })).toBe(false);
		expect(ok({ ...YEAR, artists: [{ name: "x", plays: -1 }] })).toBe(false);
	});
	test("the lists, numbered, and the lines under them", () => {
		const [artists, songs] = wrappedLists(YEAR);
		expect(artists!.rows[0]).toEqual({ label: "01 The Shins", value: "612 plays" });
		expect(songs!.rows[4]).toEqual({ label: "05 Supercut", value: "51 plays", detail: "Lorde" });
		expect(wrappedLines(YEAR)).toEqual(["top album: Oh, Inverted World by The Shins", "late nights: 18% after midnight"]);
	});
});

describe("series@1", () => {
	const ok = (d: unknown) => series.schema.safeParse(d).success;
	const LIFTS = FIXTURES["series@1"].full;
	test("every variant parses", () => {
		for (const d of Object.values(VARIANTS["series@1"])) expect(ok(d)).toBe(true);
	});
	test("rejects what it can't draw", () => {
		expect(ok({ ...LIFTS, series: [] })).toBe(false);
		expect(ok({ ...LIFTS, series: [{ label: "x", points: [] }] })).toBe(false);
		expect(ok({ ...LIFTS, series: [{ label: "x", points: [{ x: "Dec 7", y: 1 }] }] })).toBe(false);
		expect(ok({ ...LIFTS, mode: "pie" })).toBe(false);
		// The retired columns mode.
		expect(ok({ ...LIFTS, mode: "columns" })).toBe(false);
		expect(ok({ ...LIFTS, stats: [1, 2, 3, 4].map((i) => ({ label: `s${i}`, display: "1" })) })).toBe(false);
	});
	test("a line says its ends", () => {
		expect(seriesWords(LIFTS.series[0]!)).toBe("bench press, barbell: 185 to 225 (+40 lb)");
		expect(lineChange({ label: "x", points: [{ x: "2026-12-07", y: 3.25 }] })).toBe("3.3");
	});
});

describe("body@1", () => {
	const ok = (d: unknown) => body.schema.safeParse(d).success;
	const BENCH = FIXTURES["body@1"].full;
	test("every variant parses", () => {
		for (const d of Object.values(VARIANTS["body@1"])) expect(ok(d)).toBe(true);
	});
	test("rejects what it can't draw", () => {
		expect(ok({ ...BENCH, name: "bike" })).toBe(false);
		expect(ok({ ...BENCH, groups: [{ group: "chest", level: 0.5 }] })).toBe(false);
		expect(ok({ ...BENCH, groups: [{ group: "Chest", level: 1 }] })).toBe(false);
		expect(ok({ ...BENCH, live: { endedMinutesAgo: 60 } })).toBe(false);
		expect(ok({ ...BENCH, line: { ...BENCH.line, points: [] } })).toBe(false);
	});
	test("the figure in words, by level, in a sentence's names", () => {
		expect(figureLabel(VARIANTS["body@1"].lately)).toBe(
			"Muscle figure, worked: chest and shoulders; a little: biceps, lats and upper back; faint: triceps and quads",
		);
		expect(figureLabel({ groups: [] })).toBe("Muscle figure, nothing worked");
		expect(lineEnds(BENCH.line)).toEqual(["Sep 21 · 195", "Dec 7 · 225"]);
		expect(liveLine(35)).toBe("just finished · 35 min ago");
		expect(liveLine(0)).toBe("just finished · now");
	});
});

describe("calendar@1", () => {
	const ok = (d: unknown) => calendar.schema.safeParse(d).success;
	const FULL = FIXTURES["calendar@1"].full;
	const row = FULL.rows[0]!;
	test("every variant parses", () => {
		for (const d of Object.values(VARIANTS["calendar@1"])) expect(ok(d)).toBe(true);
	});
	test("rejects what it can't draw", () => {
		expect(ok({ ...FULL, rows: [] })).toBe(false);
		// Every row a cell a column (the weekdays when there are no columns).
		expect(ok({ ...FULL, rows: [{ label: "x", cells: [{ state: "on" }] }] })).toBe(false);
		expect(ok({ ...FULL, columns: ["1", "2"], rows: [row] })).toBe(false);
		expect(ok({ ...FULL, columns: undefined })).toBe(true);
		expect(ok({ ...FULL, columns: ["Mon", "T", "W", "T", "F", "S", "S"] })).toBe(false);
		expect(ok({ ...FULL, rows: [{ ...row, cells: Array(7).fill({ state: "skipped" }) }] })).toBe(false);
		expect(ok({ ...FULL, rows: [{ ...row, cells: Array(7).fill({ state: "on", level: 1.5 }) }] })).toBe(false);
		expect(ok({ ...FULL, rows: [{ ...row, cells: Array(7).fill({ state: "on", mark: "WL" }) }] })).toBe(false);
		expect(ok({ ...FULL, columns: Array(17).fill("x"), rows: [{ label: "x", cells: Array(17).fill({ state: "on" }) }] })).toBe(false);
		expect(ok({ ...FULL, rows: Array(54).fill(row) })).toBe(false);
		expect(ok({ ...FULL, legend: [{ state: "off", label: "rest" }] })).toBe(false);
	});
	test("the rows as text: a cell two wide under its head, a mark in its glyph's place", () => {
		expect(calendarRows(FULL)).toEqual([
			"        M T W T F S S",
			"Nov 23  · ■ ■ □ ■ ■ ·",
			"Nov 30  · ■ ■ ■ ■ ■ ·",
			"Dec 7   · ■ ■ ■ ■ ■ ·",
			"Dec 14  · ■ ▣ · · · ·",
		]);
		expect(calendarRows(VARIANTS["calendar@1"].softball)).toEqual(["          1 2 3 4 5 6 7 8", "Sum '26   W L W · W W L W", "Fall '26  L W W ▣ · · · ·"]);
		expect(calendarRows(VARIANTS["calendar@1"].bike)[1]).toBe("Nov 30  ■ · ■ · ■ · ·");
		expect(legendLine(FULL.legend)).toBe("■ trained  □ missed");
		expect(calendar.text(VARIANTS["calendar@1"].softball)).toContain("■ won  □ lost\nrecord: 7–3");
	});
	test("in words, by the legend's names; an on cell's strength kept visible", () => {
		expect(calendarWords(FULL)).toBe("15 trained, 1 missed");
		expect(calendarWords(VARIANTS["calendar@1"].softball)).toBe("7 won, 3 lost");
		expect(calendarWords({ rows: [FULL.rows[1]!] })).toBe("5 on");
		expect(VARIANTS["calendar@1"].bike.rows[1]!.cells.map(cellOpacity)).toEqual([0.7, undefined, 0.48, undefined, 0.85, 0.33, undefined]);
	});
});

describe("writing@1", () => {
	test("a row's lead, when set, is said in its month's place: the readers tool's read counts", () => {
		const d = VARIANTS["writing@1"].mostRead;
		expect(writing.schema.safeParse(d).success).toBe(true);
		expect(writing.text(d)).toBe(
			"readers · most read, all time: No Honey, We Have a Dashboard at Home (30 reads, https://tristantimblin.dev/txt/no-honey-we-have-a-dashboard-at-home/); Trie Autocomplete (under 10, https://tristantimblin.dev/demo/trie-autocomplete/)",
		);
		expect(writing.schema.safeParse({ ...d, rows: [{ ...d.rows[0], lead: "" }] }).success).toBe(false);
	});
});
