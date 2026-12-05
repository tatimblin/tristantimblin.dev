import { describe, expect, test } from "bun:test";
import committed from "../../data/github.json";
import { cardModel, getGithubStats, linkable, paletteCss, paletteTable, REPLAY_DAYS, shortDate, streak, type ContribDay } from "./github";
import {
	activityStep,
	classify,
	contrast,
	deltaE,
	MIN_C1,
	MIN_C4,
	MIN_DE_MID,
	MIN_DE_PR,
	MIN_DE_STEP,
	oklch,
	otherRamp,
	ramp,
	resolveRamps,
	THEME,
	THEMES,
} from "./palette";
import { cellAt, centre, CX, CY, hexPath, R, R_TODAY, spiral } from "./shared";

/** The YYYY-MM-DD `days` before `today`'s. */
const daysBefore = (today: string, days: number) =>
	new Date(Date.parse(`${today}T00:00:00Z`) - days * 864e5).toISOString().slice(0, 10);

// A spread of linguist colours: the usual, the yellows, the achromatic
// (C #555555, Crystal #000100) and some near-twins.
const LINGUIST = {
	TypeScript: "#3178c6",
	Rust: "#dea584",
	JavaScript: "#f1e05a",
	Python: "#3572a5",
	Go: "#00add8",
	Shell: "#89e051",
	C: "#555555",
	Crystal: "#000100",
	Ruby: "#701516",
	Vue: "#41b883",
	Kotlin: "#a97bff",
	"C#": "#178600",
};

describe("ramp (rule 1)", () => {
	for (const theme of THEMES)
		for (const [name, hex] of Object.entries(LINGUIST))
			test(`${theme}: ${name}'s four steps clear every guard`, () => {
				const r = ramp(hex, theme);
				expect(r).toHaveLength(4);
				expect(contrast(r[0]!, THEME[theme].card)).toBeGreaterThanOrEqual(MIN_C1[theme]);
				expect(deltaE(r[0]!, THEME[theme].pr)).toBeGreaterThanOrEqual(MIN_DE_PR);
				expect(contrast(r[3]!, THEME[theme].card)).toBeGreaterThanOrEqual(MIN_C4);
				for (let i = 1; i < 4; i++) expect(deltaE(r[i]!, r[i - 1]!)).toBeGreaterThanOrEqual(MIN_DE_STEP - 1e-9);
				// Never as grey as the PR and empty days.
				for (const c of r) expect(oklch(c)[1]).toBeGreaterThan(0.03);
			});

	test("lightness is activity: paler to deeper on paper, dimmer to brighter in the dark", () => {
		const L = (theme: "light" | "dark") => ramp(LINGUIST.TypeScript, theme).map((c) => oklch(c)[0]);
		const light = L("light");
		const dark = L("dark");
		for (let i = 1; i < 4; i++) {
			expect(light[i]!).toBeLessThan(light[i - 1]!);
			expect(dark[i]!).toBeGreaterThan(dark[i - 1]!);
		}
	});

	test("every language takes the same lightness at each step (only hue and chroma differ)", () => {
		const a = ramp(LINGUIST.TypeScript, "light").map((c) => oklch(c)[0]);
		const b = ramp(LINGUIST.Vue, "light").map((c) => oklch(c)[0]);
		for (let i = 0; i < 4; i++) expect(Math.abs(a[i]! - b[i]!)).toBeLessThan(0.02);
	});

	test("a yellow bends toward amber as it deepens", () => {
		const h = ramp(LINGUIST.JavaScript, "light").map((c) => oklch(c)[2]);
		expect(h[3]!).toBeLessThan(h[0]!);
		expect(h[0]!).toBeLessThan(oklch(LINGUIST.JavaScript)[2]);
	});

	test("an achromatic base takes a steel hue", () => {
		const h = oklch(ramp(LINGUIST.C, "light")[2]!)[2];
		expect(h).toBeGreaterThan(200);
		expect(h).toBeLessThan(260);
	});

	test("other ramps quietly, apart from the PR grey, and short of a named step 4", () => {
		for (const theme of THEMES) {
			const o = otherRamp(theme);
			expect(deltaE(o[0]!, THEME[theme].pr)).toBeGreaterThanOrEqual(MIN_DE_PR);
			for (const c of o) expect(oklch(c)[1]).toBeLessThan(0.02);
			const named = ramp(LINGUIST.TypeScript, theme)[3]!;
			expect(contrast(o[3]!, THEME[theme].card)).toBeLessThan(contrast(named, THEME[theme].card));
		}
	});
});

describe("collisions (rule 2)", () => {
	test("the top language keeps its hue; distinct languages are left alone", () => {
		const r = resolveRamps(
			[
				{ name: "TypeScript", color: LINGUIST.TypeScript },
				{ name: "Rust", color: LINGUIST.Rust },
			],
			"light",
		);
		expect(r.map((x) => x.ramp)).toEqual([ramp(LINGUIST.TypeScript, "light"), ramp(LINGUIST.Rust, "light")]);
	});

	for (const theme of THEMES)
		test(`${theme}: near-twins are pulled apart by rotating the lower-ranked ones`, () => {
			const twins = [
				{ name: "TypeScript", color: LINGUIST.TypeScript },
				{ name: "Python", color: LINGUIST.Python },
				{ name: "Go", color: LINGUIST.Go },
			];
			const r = resolveRamps(twins, theme);
			expect(r[0]!.ramp).toEqual(ramp(LINGUIST.TypeScript, theme));
			expect(r.slice(1).some((x, i) => x.ramp.join() !== ramp(twins[i + 1]!.color, theme).join())).toBe(true);
			for (let a = 0; a < r.length; a++)
				for (let b = 0; b < a; b++)
					expect(deltaE(r[a]!.ramp[2]!, r[b]!.ramp[2]!)).toBeGreaterThanOrEqual(MIN_DE_MID);
		});

	test("none for no languages", () => {
		expect(resolveRamps([], "light")).toEqual([]);
	});
});

describe("cap and days (rule 3)", () => {
	const day = (count: number, langs?: Record<string, number>) => ({ count, langs });

	test("names the top three by days led, the rest are other; no-language days are pr, zero days empty", () => {
		const days = [
			...Array.from({ length: 10 }, () => day(3, { TypeScript: 3 })),
			...Array.from({ length: 6 }, () => day(2, { Rust: 2 })),
			...Array.from({ length: 4 }, () => day(1, { Python: 1 })),
			...Array.from({ length: 3 }, () => day(1, { Go: 1 })),
			day(4),
			day(0),
		];
		const v = classify(days);
		expect(v.shown).toEqual(["TypeScript", "Rust", "Python"]);
		expect(v.classOf(day(1, { Go: 1 }))).toBe("other");
		expect(v.classOf(day(4))).toBe("pr");
		expect(v.classOf(day(0, { Rust: 1 }))).toBe("empty");
		expect(v.classOf(day(1, { Rust: 1 }))).toBe("Rust");
	});

	test("a day goes to the language with most commits; a tie to the one with more overall", () => {
		const v = classify([day(5, { TypeScript: 5 }), day(2, { Rust: 2 })]);
		expect(v.dominant({ Rust: 3, TypeScript: 1 })).toBe("Rust");
		expect(v.dominant({ Rust: 1, TypeScript: 1 })).toBe("TypeScript");
		expect(v.dominant({})).toBeNull();
	});

	test("a language leading under 5% of the language days is not named", () => {
		const days = [...Array.from({ length: 40 }, () => day(1, { TypeScript: 1 })), day(1, { Rust: 1 })];
		expect(classify(days).shown).toEqual(["TypeScript"]);
	});

	test("activity steps on fixed counts", () => {
		expect([0, 1, 2, 3, 7, 8, 16, 17, 99].map(activityStep)).toEqual([0, 1, 1, 2, 2, 3, 3, 4, 4]);
	});
});

describe("streak", () => {
	const days = (counts: number[]): ContribDay[] =>
		counts.map((count, i) => ({ date: daysBefore("2026-12-04", counts.length - 1 - i), count }));

	test("the run ending today", () => expect(streak(days([1, 0, 2, 3, 1]))).toBe(3));
	test("today with nothing yet does not break it", () => expect(streak(days([0, 2, 3, 0]))).toBe(2));
	test("two empty days do", () => expect(streak(days([4, 0, 0]))).toBe(0));
	test("no days", () => expect(streak([])).toBe(0));
});

describe("spiral geometry", () => {
	test("today at the centre, then each ring in full: 1, 6, 12 …", () => {
		const s = spiral(1 + 6 + 12);
		expect(s[0]).toEqual([0, 0]);
		const ring = ([q, r]: [number, number]) => Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r));
		expect(s.slice(1, 7).every((c) => ring(c) === 1)).toBe(true);
		expect(s.slice(7).every((c) => ring(c) === 2)).toBe(true);
		expect(new Set(s.map((c) => c.join())).size).toBe(s.length);
	});

	test("each step of the spiral is to a neighbour", () => {
		const s = spiral(200);
		for (let i = 2; i < s.length; i++) {
			const [x0, y0] = centre(...s[i - 1]!);
			const [x1, y1] = centre(...s[i]!);
			// A ring's start is a jump outward; within a ring each step is one hex.
			const d = Math.hypot(x1 - x0, y1 - y0);
			const ringStart = [7, 19, 37, 61, 91, 127, 169].includes(i);
			if (!ringStart) expect(d).toBeCloseTo(Math.sqrt(3) * R, 5);
		}
	});

	test("a point maps back to the cell whose hexagon holds it", () => {
		for (const [q, r] of spiral(100)) {
			const [x, y] = centre(q, r);
			expect(cellAt(x, y)).toEqual([q, r]);
			// Near its corners, still inside.
			for (let k = 0; k < 6; k++) {
				const a = (Math.PI / 3) * k + Math.PI / 6;
				expect(cellAt(x + 0.9 * R * Math.cos(a), y + 0.9 * R * Math.sin(a))).toEqual([q, r]);
			}
		}
		expect(cellAt(CX, CY)).toEqual([0, 0]);
	});
});

describe("dates", () => {
	test("a link's name: short in this year, with the year before it", () => {
		expect(shortDate("2026-12-02", "2026-12-04")).toBe("Dec 2");
		expect(shortDate("2025-12-22", "2026-12-04")).toBe("Dec 22, 2025");
	});
});

describe("the card", () => {
	const dates = Array.from({ length: 60 }, (_, i) => daysBefore("2026-12-04", 59 - i));
	const raw = {
		username: "someone",
		days: dates.map((date) => [date, 3]),
		dayLanguages: Object.fromEntries(dates.map((d, i) => [d, i % 3 ? { TypeScript: 2 } : { Rust: 1 }])),
		languageColors: { TypeScript: "#3178c6", Rust: "#dea584" },
		upstream: [
			{ date: "2026-12-02", repo: "o/r", number: 7, url: "https://github.com/o/r/pull/7" },
			{ date: "2026-10-05", repo: "o/old", number: 1, url: "https://github.com/o/old/pull/1" },
			{ date: "2026-12-03", repo: "x/y", number: 2, url: "javascript:alert(1)" },
		],
	};
	const model = cardModel(getGithubStats(raw))!;

	test("streak and main language", () => {
		expect(model.streak).toBe(60);
		expect(model.main).toBe("TypeScript");
	});

	test("an upstream day on the card is a link, named in full; one off it is not", () => {
		expect(model.links.map((l) => [l.i, l.name])).toEqual([[2, "o/r pull request #7, opened Dec 2"]]);
	});

	test("the client data names each day by index, newest first", () => {
		expect(model.data.days).toHaveLength(60);
		expect(model.data.langs[model.data.days[0]!]).toBe("TypeScript");
		expect(model.data.langs[model.data.days[2]!]).toBe("Rust");
		expect(model.data.swatch).toEqual(["0", "1"]);
		// A day with no commit language is -1 (the label stays at rest on it).
		const bare = cardModel(getGithubStats({ ...raw, dayLanguages: {} }))!;
		expect(bare.data.days.every((k) => k === -1)).toBe(true);
	});

	test("the fills' CSS covers both themes for every class drawn", () => {
		const css = paletteCss(paletteTable(["TypeScript", "Rust"], raw.languageColors));
		for (const theme of THEMES)
			for (const cls of [".fe", ".fp", ".fo1", ".fo4", ".f01", ".f14", ".sw-0", ".sw-1", ".sw-o"])
				expect(css).toContain(`[data-theme="${theme}"] .wx-github ${cls}{`);
		for (const p of model.paths) expect(css).toContain(`.${p.cls}{`);
		// A PR icon on each fill: whichever of the ink and the card stands out
		// more. Step 1 (paler than the card's ink on paper, dimmer in the dark)
		// takes the ink; step 4 the card.
		for (const theme of THEMES) {
			const ic = (cls: string) =>
				css.match(new RegExp(`\\[data-theme="${theme}"\\] \\.wx-github \\.ic-${cls}\\{fill:(#[0-9a-f]+);stroke:\\1\\}`))?.[1];
			expect(ic("f01")).toBe(THEME[theme].ink);
			expect(ic("f04")).toBe(THEME[theme].card);
			expect(ic("fe")).toBe(THEME[theme].ink);
		}
	});

	test("the replay starts a fortnight back and counts the streak up to today's", () => {
		const r = model.data.replay!;
		expect(r.n).toBe(REPLAY_DAYS);
		expect(r.streaks).toHaveLength(REPLAY_DAYS + 1);
		expect(r.streaks[0]).toBe(60);
		expect(r.streaks[REPLAY_DAYS]).toBe(60 - REPLAY_DAYS);
		expect(r.up).toEqual([2]);
		// Every drawn slot can look n days back; each code names a fill with both colours.
		expect(r.seq.length).toBe(60);
		for (const ch of r.seq) {
			const code = ch.charCodeAt(0) - 48;
			expect(r.fills.light[code]).toHaveLength(2);
			expect(r.fills.dark[code]).toHaveLength(2);
		}
		// Day 0 (today, TypeScript, 3 commits): the main language's step 2.
		expect(r.fills.light[r.seq.charCodeAt(0) - 48]![0]).toBe(paletteTable(["TypeScript", "Rust"], raw.languageColors).light.f02![0]);
	});

	test("today is its own grown hex, over the gutter, and in no other path", () => {
		expect(model.today).not.toBeNull();
		const [x0] = model.today!.d.slice(1).split(",").map(Number);
		// Its first corner (30°) is R_TODAY out from the centre, past where a
		// neighbour's begins (R_DRAWN).
		expect(x0! - CX).toBeCloseTo(R_TODAY * Math.cos(Math.PI / 6), 1);
		for (const p of model.paths) expect(p.d).not.toContain(model.today!.d);
		// Today a PR day: no separate hex; its link's is the grown one.
		const up = cardModel(
			getGithubStats({ ...raw, upstream: [{ ...raw.upstream[0], date: "2026-12-04" }] }),
		)!;
		expect(up.today).toBeNull();
		expect(up.links[0]!.i).toBe(0);
		expect(up.links[0]!.hex).toBe(hexPath(CX, CY, R_TODAY));
	});

	test("no data, no card", () => {
		expect(cardModel(getGithubStats({}))).toBeNull();
	});

	test("links are only where they can be seen and reached", () => {
		expect(linkable(CX, CY)).toBe(true);
		expect(linkable(CX - 100, CY - 70)).toBe(false); // under the label
		expect(linkable(CX + 103, CY)).toBe(false); // cut by the edge
		// Under the label's halo (rxRust's day, Sep 16): not a link; beside today: one.
		expect(linkable(CX - 6.4, CY - 55.5)).toBe(false);
		expect(linkable(CX + 6.4, CY + 11.1)).toBe(true);
	});
});

describe("the committed github.json", () => {
	const model = cardModel(getGithubStats(committed));

	test("renders a card, with a main language", () => {
		expect(model).not.toBeNull();
		expect(model!.main).not.toBeNull();
	});

	test("the client data carries language names and day indexes only", () => {
		const { data } = model!;
		expect(Object.keys(data).sort()).toEqual(["days", "langs", "replay", "swatch"]);
		// The replay: fill codes and colours, link indexes, streaks, the icon. No names.
		expect(Object.keys(data.replay!).sort()).toEqual(["fills", "icon", "iconSize", "n", "seq", "streaks", "up"]);
		for (const l of data.langs) expect(Object.keys(committed.languageColors)).toContain(l);
	});
});
