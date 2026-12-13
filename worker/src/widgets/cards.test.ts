// The kinds the newer tools draw (tally@1, film@1): their text, their ANSI
// (every line within its width, snapshotted), and what their schemas refuse.
// The older kinds' tests are in widgets.test.ts.

import { describe, expect, test } from "bun:test";
import stringWidth from "string-width";
import { checkEvent, type WidgetEvent } from "../core/events";
import { plain } from "./ansi";
import type { AnsiContext, DefinedWidget } from "./define";
import type { FilmData } from "./film";
import { film, tally } from "./index";
import type { TallyData } from "./tally";

export const GYM_WEEK: TallyData = {
	name: "hevy",
	title: "gym · this week",
	metric: "days trained",
	value: 3,
	display: "3",
	unit: { one: "day trained", other: "days trained" },
	window: { label: "this week", from: "2026-12-07", to: "2026-12-13", through: "2026-12-11", rolling: false, partial: true },
	exact: true,
	target: { label: "planned so far", value: 4 },
	items: [
		{ label: "workouts", value: "3" },
		{ label: "work sets", value: "52" },
		{ label: "planned days hit", value: "3" },
	],
};
export const RIDES_MONTH: TallyData = {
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

export const FILM_SEEN: FilmData = {
	name: "amc",
	title: "You Can See Everything",
	when: "seen",
	date: "2026-11-21",
	day: "Saturday",
	genre: "Drama",
	poster: "https://image.tmdb.org/t/p/w185/Ap8QwmKfSjYbWC4XIP8w9pdn72O.jpg",
	href: "https://www.imdb.com/title/tt45368240/",
};
export const FILM_BOOKED: FilmData = {
	title: "A film whose name runs on long enough to be cut at forty columns: Part Two",
	when: "upcoming",
	date: "2026-12-18",
	day: "Friday",
};

/** Every case, by kind. */
export const CASES: [DefinedWidget, unknown[]][] = [
	[tally as DefinedWidget, [GYM_WEEK, RIDES_MONTH]],
	[film as DefinedWidget, [FILM_SEEN, FILM_BOOKED]],
];

const show = (lines: string[]) => "\n" + lines.join("\n").replaceAll("\x1b", "\\e") + "\n";
const seen = (line: string) => stringWidth(plain(line));

for (const [kind, data] of CASES)
	describe(`${kind.key}`, () => {
		test("ansi: every line within its width, at every width", () => {
			for (let width = 1; width <= 130; width += width < 24 ? 1 : 7)
				for (const color of ["none", "truecolor"] as const)
					for (const unicode of [true, false]) {
						const ctx: AnsiContext = { width, color, unicode, osc8: color !== "none" };
						for (const d of data) {
							const lines = kind.ansi(d, ctx);
							expect(lines.length).toBeGreaterThan(0);
							expect(lines.filter((l) => seen(l) > width)).toEqual([]);
						}
					}
		});
		test("ansi snapshot at 40 and 80 columns", () => {
			const out = [40, 80].flatMap((width) => data.map((d) => show(kind.ansi(d, { width, color: "256", unicode: true, osc8: true }))));
			expect(out.join("")).toMatchSnapshot();
		});
		test("make writes its text; checkEvent reads it", () => {
			for (const d of data) {
				const w = kind.make(d);
				expect(w.text).toBe(kind.text(d));
				const e: WidgetEvent = { type: "widget", id: "w1", status: "ready", ...w };
				expect(checkEvent(e)).toEqual(e);
			}
		});
	});

describe("tally@1", () => {
	test("text: one plain line with the window, the target, the comparison", () => {
		expect(tally.text(GYM_WEEK)).toBe(
			"gym · this week: 3 days trained (Dec 7 – Dec 13, through Dec 11). planned so far: 4. workouts: 3, work sets: 52, planned days hit: 3",
		);
		expect(tally.text(RIDES_MONTH)).toStartWith("bay wheels · November 2026, a title long enough to be cut at forty columns: 1 ride (Nov 1 – Nov 30, not exact). October 2026: 4 (3 fewer)");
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
	test("text: the film, seen or booked, the day and the genre", () => {
		expect(film.text(FILM_SEEN)).toBe("You Can See Everything: seen Saturday, November 21, 2026 (Drama)");
		expect(film.text(FILM_BOOKED)).toBe("A film whose name runs on long enough to be cut at forty columns: Part Two: booked for Friday, December 18, 2026");
	});
	test("rejects what it can't draw: a poster or link that isn't https, a date that isn't ISO, another when", () => {
		for (const bad of [
			{ ...FILM_SEEN, poster: "http://image.tmdb.org/t/p/w185/x.jpg" },
			{ ...FILM_SEEN, poster: "javascript:alert(1)" },
			{ ...FILM_SEEN, href: "http://www.imdb.com/" },
			{ ...FILM_SEEN, date: "Nov 21" },
			{ ...FILM_SEEN, when: "soon" },
			{ ...FILM_SEEN, title: "" },
		])
			expect(film.schema.safeParse(bad).success).toBe(false);
	});
});
