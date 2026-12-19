import { describe, expect, test } from "bun:test";
import committed from "../../data/github.json";
import { cardModel, getGithubStats, ICON_MIN, linkable, paletteCss, paletteTable, REPLAY_DAYS } from "./github";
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
import { cellAt, centre, CX, CY, headline, hexPath, R, R_DRAWN, spiral } from "./shared";
import { bucketOf, stepTimes, swapTimes } from "./replay";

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
});

describe("the replay's steps", () => {
	test("quick at first, then a long tail: each interval longer, the last ~850ms, ~3.2s of beats", () => {
		const t = stepTimes(14);
		const gaps = t.map((v, i) => v - (t[i - 1] ?? 0));
		expect(gaps[0]).toBeLessThan(30);
		for (let i = 1; i < gaps.length; i++) expect(gaps[i]).toBeGreaterThan(gaps[i - 1]!);
		expect(gaps.at(-1)).toBeCloseTo(850, 6);
		expect(t.at(-1)).toBeGreaterThan(2900);
		expect(t.at(-1)).toBeLessThan(3400);
	});

	test("the scatter: seeded buckets, ≤25% of the room early and ≤60% late, never past the next beat; settled by ~3.7s", () => {
		const t = stepTimes(14);
		const swap = swapTimes(t);
		// Seeded: the same buckets every time, all eight used, none dominant.
		const counts = Array(8).fill(0);
		for (let j = 0; j < 500; j++) {
			expect(bucketOf(j)).toBe(bucketOf(j));
			counts[bucketOf(j)]++;
		}
		for (const c of counts) expect(c).toBeGreaterThan(40);
		for (let m = 0; m < 14; m++) {
			const room = m < 13 ? t[m + 1]! - t[m]! : t[m]! - t[m - 1]!;
			const most = swap(m, 0, 7) - t[m]!;
			expect(swap(m, 0, 0)).toBeCloseTo(t[m]!, 6); // bucket 0 is on the beat
			expect(most).toBeLessThanOrEqual((m < 4 ? 0.25 : 0.6) * room + 1e-9);
			// Each slot's times rise step on step.
			if (m < 13) for (let b = 0; b < 8; b++) expect(swap(m, 5, b)).toBeLessThan(swap(m + 1, 5, b));
			// And the outward bias holds: a ring further out swaps later.
			expect(swap(m, 3, 2)).toBeGreaterThan(swap(m, 2, 2));
		}
		expect(swap(13, 0, 7) - t[13]!).toBeGreaterThan(0.45 * (t[13]! - t[12]!)); // looser in the tail
		const settled = swap(13, 13, 7);
		expect(settled).toBeGreaterThan(3300);
		expect(settled).toBeLessThan(3900);
	});
});

describe("hit-testing", () => {
	test("a point maps back to the cell whose hexagon holds it", () => {
		for (const [q, r] of spiral(100)) {
			const [x, y] = centre(q, r);
			expect(cellAt(x, y)).toEqual([q, r]);
			for (let k = 0; k < 6; k++) {
				const a = (Math.PI / 3) * k + Math.PI / 6;
				expect(cellAt(x + 0.9 * R * Math.cos(a), y + 0.9 * R * Math.sin(a))).toEqual([q, r]);
			}
		}
		expect(cellAt(CX, CY)).toEqual([0, 0]);
	});
});

describe("the card", () => {
	const dates = Array.from({ length: 60 }, (_, i) => daysBefore("2026-12-04", 59 - i));
	const raw = {
		username: "someone",
		stars: 38,
		// A project on most days: own public repos, someone else's, none.
		days: dates.map((date, i) => [date, 3, i === 59 ? 0 : i === 58 ? 1 : i === 57 ? null : i % 2 ? 0 : null]),
		repos: [
			{ name: "someone/site", url: "https://github.com/someone/site", lang: "TypeScript" },
			{ name: "else/engine", url: "https://github.com/else/engine", lang: "Rust" },
		],
		dayLanguages: Object.fromEntries(dates.map((d, i) => [d, i % 3 ? { TypeScript: 2 } : { Rust: 1 }])),
		languageColors: { TypeScript: "#3178c6", Rust: "#dea584" },
		upstream: [
			{ date: "2026-12-02", repo: "o/r", number: 7, url: "https://github.com/o/r/pull/7" },
			{ date: "2026-10-05", repo: "o/old", number: 1, url: "https://github.com/o/old/pull/1" },
			{ date: "2026-12-03", repo: "x/y", number: 2, url: "javascript:alert(1)" },
		],
	};
	const model = cardModel(getGithubStats(raw))!;

	test("stars and main language", () => {
		expect(model.stars).toBe(38);
		expect(model.main).toBe("TypeScript");
	});

	test("an upstream day on the card is a link, named in full; one off it is not", () => {
		expect(model.links.map((l) => [l.i, l.name])).toEqual([[2, "o/r pull request #7, opened Dec 2"]]);
	});

	test("the fills' CSS covers every class drawn, in the light set, keyed on no theme attribute", () => {
		const css = paletteCss(paletteTable(["TypeScript", "Rust"], raw.languageColors));
		for (const cls of [".fe", ".fp", ".fo1", ".fo4", ".f01", ".f14", ".sw-0"]) expect(css).toContain(`.wx-github ${cls}{`);
		expect(css).not.toContain("data-theme");
		expect(css).toContain(`.wx-github .fe{fill:${paletteTable(["TypeScript", "Rust"], raw.languageColors).light.fe![0]}}`);
		for (const p of model.paths) expect(css).toContain(`.${p.cls}{`);
		// A PR icon on each fill: a shade of the fill's own ramp, tone on tone,
		// the step that contrasts most with it (on step 1 a deep one, on step 4
		// a pale one), never under ICON_MIN; where no step of the ramp reaches
		// that, the theme's ink or card.
		const table = paletteTable(["TypeScript", "Rust"], raw.languageColors);
		for (const theme of THEMES) {
			const ramp = [1, 2, 3, 4].map((s) => table[theme][`f0${s}`]![0]);
			expect(table[theme].f01![1]).toBe(ramp[3]); // the palest step takes the deepest
			expect(table[theme].f04![1]).toBe(ramp[0]); // and the other way round
			for (const [fill, icon] of Object.values(table[theme])) {
				expect(icon).not.toBe(fill);
				expect(contrast(icon, fill)).toBeGreaterThanOrEqual(ICON_MIN);
			}
			// The "other" ramp's middle steps are too close for tone on tone.
			expect([THEME[theme].ink, THEME[theme].card]).toContain(table[theme].fo2![1]);
		}
	});

	test("the replay starts a fortnight back", () => {
		const r = model.data.replay!;
		expect(r.n).toBe(REPLAY_DAYS);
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

	test("today's hex is the same size as any other", () => {
		const t = hexPath(CX, CY, R_DRAWN);
		expect(model.paths.some((p) => p.d.includes(t))).toBe(true);
	});

	test("the label at rest is the stars, linking to the owner's repositories", () => {
		expect(model.rest).toEqual({
			kind: "stars",
			big: "",
			lang: "",
			sw: "",
			url: "https://github.com/someone?tab=repositories",
			name: `${model.data.stars} stars on GitHub`,
		});
	});

	test("a day's headline: its project, the name alone for the owner's, owner/name for anyone else's", () => {
		const { data } = model;
		const at = (i: number) => data.repos[data.days.charCodeAt(i) - 49] ?? null;
		expect(headline({ repo: at(0), when: "Today" }, data)).toEqual({
			kind: "repo",
			big: "site",
			lang: "TypeScript",
			sw: "sw-0",
			url: "https://github.com/someone/site",
			name: "Today: someone/site, TypeScript, on GitHub",
		});
		expect(headline({ repo: at(1), when: "Dec 3" }, data).big).toBe("else/engine");
		// No project: the stars, said as a day without one.
		expect(headline({ repo: at(2), when: "Dec 2" }, data)).toMatchObject({
			kind: "stars",
			url: data.starsUrl,
			name: `Dec 2: no public project. ${data.stars} stars on GitHub`,
		});
		// A PR day names its PR.
		const pr = { repo: "else/docs", url: "https://github.com/else/docs/pull/1", name: "else/docs pull request #1" };
		expect(headline({ pr, repo: at(0) }, data)).toMatchObject({ kind: "pr", big: "else/docs", url: pr.url, name: pr.name });
	});

	test("a project index that names no published repository counts as none", () => {
		const none = cardModel(getGithubStats({ ...raw, days: dates.map((date) => [date, 3, 9]) }))!;
		expect(none.data.repos).toEqual([]);
		expect([...none.data.days].every((c) => c === "0")).toBe(true);
	});

	test("a repository without a primary language has no language (and no swatch)", () => {
		const bare = cardModel(
			getGithubStats({ ...raw, repos: [{ name: "someone/site", url: "https://github.com/someone/site" }, raw.repos[1]] }),
		)!;
		expect(bare.data.repos[0]).toEqual(["someone/site", "https://github.com/someone/site", "", "", "site"]);
	});

	test("the client data: each day's project by spiral index, the projects it may name, and today", () => {
		const { data } = model;
		expect(data.today).toBe("2026-12-04");
		// Today: someone/site; yesterday: else/engine; the day before: none.
		const at = (i: number) => data.days.charCodeAt(i) - 48;
		expect(data.repos[at(0) - 1]).toEqual(["someone/site", "https://github.com/someone/site", "TypeScript", "sw-0", "site"]);
		expect(data.repos[at(1) - 1]).toEqual(["else/engine", "https://github.com/else/engine", "Rust", "sw-1", "else/engine"]);
		expect(at(2)).toBe(0);
		expect(data.days.length).toBe(60);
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

	test("the client data: today, the projects (public repositories only, from the file), a day each, the replay", () => {
		const { data } = model!;
		expect(Object.keys(data).sort()).toEqual(["days", "replay", "repos", "stars", "starsUrl", "today"]);
		expect(data.starsUrl).toBe(`https://github.com/${committed.username}?tab=repositories`);
		const published = new Set(committed.repos.map((r) => r.name));
		for (const [name, url] of data.repos) {
			expect(published.has(name)).toBe(true);
			expect(url).toBe(`https://github.com/${name}`);
		}
		expect(Object.keys(data.replay!).sort()).toEqual(["fills", "icon", "iconSize", "n", "seq", "up"]);
	});
});
