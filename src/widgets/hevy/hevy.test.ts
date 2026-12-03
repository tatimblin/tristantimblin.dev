import { describe, expect, test } from "bun:test";
import committed from "../../data/hevy.json";
import { FIGURE_GROUPS } from "../../../tools/hevy/lib.mjs";
import {
	cardModel,
	consistencyColour,
	dayFigure,
	deltaLabel,
	getHevyStats,
	GROUP_LAYERS,
	HEAT_FULL,
	HEAT_OFF,
	heatAlt,
	heatLayers,
	heatLevel,
	layerOpacity,
	LAYERS,
} from "./hevy";
import {
	addDays,
	CHART_EMPTY,
	CHART_FLOOR,
	CHART_W,
	dayAt,
	dayValueText,
	dayX,
	heightAt,
	heights,
	longDate,
	shortDate,
	slots,
} from "./shared";

describe("heat", () => {
	test("about twenty fresh sets light a muscle fully", () => {
		expect(HEAT_FULL).toBe(20);
		expect(heatLevel(10)).toBe(0.5);
		expect(heatLevel(40)).toBe(1);
		expect(heatLevel(0)).toBe(0);
	});

	test("abs light both layers; a layer two groups feed takes the hotter", () => {
		expect(heatLayers({ abdominals: 10, upper_back: 4, traps: 6, forearms: 20 })).toEqual({
			traps: 0.3,
			abdominals: 0.5,
			obliques: 0.5,
		});
	});

	test("a layer under the threshold is off", () => {
		expect(heatLayers({ chest: HEAT_FULL * HEAT_OFF * 0.9 })).toEqual({});
	});

	test("a lit layer is faint, half or full: cooling, warm, hot", () => {
		expect(layerOpacity(0)).toBe(0);
		expect(layerOpacity(HEAT_OFF / 2)).toBe(0);
		expect(layerOpacity(HEAT_OFF)).toBe(0.25);
		expect(layerOpacity(0.3)).toBe(0.55);
		expect(layerOpacity(0.5)).toBe(1);
		expect(layerOpacity(1)).toBe(1);
	});

	test("a day's figure is every layer's opacity, in LAYERS order", () => {
		const fig = dayFigure({ chest: 20, abdominals: 2 });
		expect(fig).toHaveLength(LAYERS.length);
		expect(fig[LAYERS.indexOf("chest")]).toBe(1);
		expect(fig[LAYERS.indexOf("obliques")]).toBe(fig[LAYERS.indexOf("abdominals")]);
		expect(fig[LAYERS.indexOf("calves")]).toBe(0);
	});

	test("the fetcher publishes exactly the groups the figure has layers for", () => {
		expect([...FIGURE_GROUPS].sort()).toEqual(Object.keys(GROUP_LAYERS).sort());
	});

	test("the alt names the hottest and what is cooling", () => {
		expect(heatAlt({ chest: 20, shoulders: 18, quadriceps: 1 })).toBe(
			"Muscle heat over the last 3 weeks: chest and shoulders hottest; back, arms, core and legs cooling",
		);
		expect(heatAlt({})).toBe("Muscle heat over the last 3 weeks: nothing trained");
	});
});

describe("the readings", () => {
	test("a week's change on the week before", () => {
		expect(deltaLabel(223.4, 323.7)).toBe("↓31%");
		expect(deltaLabel(633.3, 371.6)).toBe("↑70%");
		expect(deltaLabel(100, 100.2)).toBe("±0%");
		expect(deltaLabel(100, 0)).toBe("–");
	});

	test("consistency on a fixed scale of the ramp's five steps", () => {
		expect(consistencyColour(0, 5)).toBe("var(--hv-ramp-0)");
		expect(consistencyColour(5, 5)).toBe("var(--hv-ramp-4)");
		expect(consistencyColour(2, 5)).toBe("color-mix(in oklch, var(--hv-ramp-1) 40%, var(--hv-ramp-2))");
		expect(consistencyColour(0, 0)).toBe("var(--hv-ramp-0)");
	});
});

describe("dates", () => {
	test("as the card says them", () => {
		expect(shortDate("2026-10-09")).toBe("9 Oct");
		expect(longDate("2026-12-03")).toBe("Thu 3 Dec");
		expect(addDays("2026-11-30", 3)).toBe("2026-12-03");
	});
});

describe("the chart", () => {
	test("eight blocks across the width, gaps between", () => {
		const s = slots(8);
		expect(s[0]![0]).toBe(0);
		expect(s[7]![1]).toBeCloseTo(CHART_W);
		expect(s[1]![0] - s[0]![1]).toBeCloseTo(2.5);
	});

	test("a week's height is its share of the most effort, over a floor", () => {
		expect(heights([100, 50, 0])).toEqual([1, CHART_FLOOR + (1 - CHART_FLOOR) * 0.5, CHART_EMPTY]);
	});

	test("the silhouette passes through each block's centre and eases between", () => {
		const v = [1, 0.5];
		const [[a0, a1], [b0, b1]] = slots(2);
		expect(heightAt(v, (a0! + a1!) / 2)).toBe(1);
		expect(heightAt(v, (b0! + b1!) / 2)).toBe(0.5);
		expect(heightAt(v, ((a0! + a1!) / 2 + (b0! + b1!) / 2) / 2)).toBeCloseTo(0.75);
		expect(heightAt(v, 0)).toBe(1);
	});

	test("a pointer x is a day of 56, and each day's x maps back to it", () => {
		for (let day = 0; day < 56; day++) expect(dayAt(dayX(day, 8), 8)).toEqual({ day, week: Math.floor(day / 7) });
		expect(dayAt(-5, 8)).toEqual({ day: 0, week: 0 });
		expect(dayAt(CHART_W + 5, 8)).toEqual({ day: 55, week: 7 });
	});
});

describe("the committed file", () => {
	const stats = getHevyStats(committed);
	const card = cardModel(stats)!;

	test("eight whole weeks back to back, a day of heat for each of their days", () => {
		expect(stats.weeks).toHaveLength(8);
		expect(stats.days).toHaveLength(56);
		expect(stats.profileUrl).toStartWith("https://");
		expect(addDays(stats.weeks[0]!.from, 55)).toBe(stats.weeks.at(-1)!.to);
	});

	test("the card's model: a block a week, the last day's Figure and figure", () => {
		expect(card.blocks).toHaveLength(8);
		expect(card.data.days).toHaveLength(56);
		expect(card.data.days.every((d) => d.length === LAYERS.length)).toBe(true);
		expect(card.latest.day).toBe(55);
		expect(card.latest.num).toBe(card.data.weeks[7]!.num);
		expect(card.latest.figure).toEqual(card.data.days[55]!);
	});

	test("the chart's ends are its first and last dates, never \"today\"", () => {
		expect(card.ends).toEqual([shortDate(stats.weeks[0]!.from), shortDate(stats.weeks.at(-1)!.to)]);
	});

	test("the slider's words for a day", () => {
		const text = dayValueText(card.data, 55);
		expect(text).toStartWith(`${longDate(stats.weeks.at(-1)!.to)}, week of `);
		expect(text).toMatch(/\d of 5 planned days$/);
	});

	test("a broken file is an empty card, not a throw", () => {
		expect(getHevyStats(null)).toMatchObject({ username: "", weeks: [], days: [] });
		expect(cardModel(getHevyStats(null))).toBeNull();
	});

	test("a file whose days would land on the wrong dates is refused whole", () => {
		const week = (from: string) => ({ from, to: addDays(from, 6), effort: 10, hit: 1, planned: 5 });
		const days = (n: number) => Array.from({ length: n }, () => ({ chest: 1 }));
		const ok = { username: "me", weeks: [week("2026-11-26"), week("2026-12-03")], days: days(14) };
		expect(getHevyStats(ok).weeks).toHaveLength(2);
		const refused = [
			{ ...ok, weeks: [week("2026-11-26"), { ...week("2026-12-03"), effort: "lots" }] }, // a bad number
			{ ...ok, weeks: [week("2026-11-26"), {}] }, // no dates
			{ ...ok, weeks: [week("2026-11-26"), week("2026-12-04")] }, // a day missing between
			{ ...ok, weeks: [week("2026-11-26"), { ...week("2026-12-03"), to: "2026-12-08" }] }, // not seven days
			{ ...ok, days: days(13) }, // a day short
			{ ...ok, days: [...days(13), null] }, // a day that is not one
		];
		for (const raw of refused) {
			const stats = getHevyStats(raw);
			expect(stats).toMatchObject({ username: "me", weeks: [], days: [] });
			expect(cardModel(stats)).toBeNull();
		}
		// A value that is not a number is dropped from its day; the day keeps its place.
		expect(getHevyStats({ ...ok, days: [{ chest: "hot", lats: 2 }, ...days(13)] }).days[0]).toEqual({ lats: 2 });
	});
});
