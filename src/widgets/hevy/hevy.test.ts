import { describe, expect, test } from "bun:test";
import committed from "../../data/hevy.json";
import { FIGURE_GROUPS } from "../../../data/src/hevy/rules";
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
	projectedEffort,
	type Week,
} from "./hevy";
import { addDays } from "@whois/domain/time";
import {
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

	test("the week in progress: its days hit of its planned days so far; none so far is the palest, not a miss", () => {
		expect(consistencyColour(2, 2)).toBe("var(--hv-ramp-4)");
		expect(consistencyColour(1, 2)).toBe("var(--hv-ramp-2)");
		expect(consistencyColour(0, 0)).toBe(consistencyColour(0, 5));
	});

	const week = (w: Partial<Week>): Week => ({
		from: "2026-11-30",
		to: "2026-12-06",
		elapsed: 3,
		effort: 200,
		before: 150,
		hit: 2,
		planned: 2,
		plan: 5,
		...w,
	});

	test("the projection: so far at the pace of the planned days so far, capped at the chart's most", () => {
		expect(projectedEffort(week({}), 400, 1000)).toBe(500); // 200 × 5 / 2
		expect(projectedEffort(week({}), 400, 450)).toBe(450); // no record claimed
		expect(projectedEffort(week({ effort: 600 }), 400, 450)).toBe(600); // never under what is done
		expect(projectedEffort(week({ elapsed: 6, planned: 5, hit: 4 }), 400, 1000)).toBe(200); // the plan is in
		expect(projectedEffort(week({ elapsed: 7, planned: 5 }), 400, 1000)).toBe(200); // a whole week is itself
	});

	test("with no planned day yet (Tuesday morning), the projection is the week before's", () => {
		expect(projectedEffort(week({ elapsed: 1, effort: 0, planned: 0, hit: 0 }), 400, 1000)).toBe(400);
		expect(projectedEffort(week({ elapsed: 1, effort: 50, planned: 0, hit: 0 }), 400, 300)).toBe(300);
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

	test("in the week in progress, a day still to come is yesterday", () => {
		expect(dayAt(CHART_W, 8, 51)).toEqual({ day: 51, week: 7 }); // Sunday's x, three days in
		expect(dayAt(dayX(50, 8), 8, 51)).toEqual({ day: 50, week: 7 });
		expect(dayAt(dayX(52, 8), 8, 49)).toEqual({ day: 49, week: 7 }); // Monday only
	});
});

describe("the committed file", () => {
	const stats = getHevyStats(committed);
	const card = cardModel(stats)!;
	const now = stats.weeks.at(-1)!;
	const last = stats.days.length - 1;

	test("eight calendar weeks back to back, a day of heat for each of their days up to yesterday", () => {
		expect(stats.weeks).toHaveLength(8);
		expect(new Date(`${stats.weeks[0]!.from}T12:00:00Z`).getUTCDay()).toBe(1);
		expect(stats.days).toHaveLength(49 + now.elapsed);
		expect(stats.weeks.slice(0, -1).every((w) => w.elapsed === 7)).toBe(true);
		expect(stats.profileUrl).toStartWith("https://");
		expect(addDays(stats.weeks[0]!.from, 55)).toBe(now.to);
	});

	test("the card's model: a block a week, the last day's Figure and figure", () => {
		expect(card.blocks).toHaveLength(8);
		expect(card.data.days).toHaveLength(stats.days.length);
		expect(card.data.days.every((d) => d.length === LAYERS.length)).toBe(true);
		expect(card.latest.day).toBe(last);
		expect(card.latest.num).toBe(card.data.weeks[7]!.num);
		expect(card.latest.num).toBe(deltaLabel(now.effort, now.before));
		expect(card.latest.figure).toEqual(card.data.days[last]!);
	});

	test("only the week in progress has a projection, and only when it is", () => {
		expect(card.blocks.slice(0, -1).every((b) => !b.ghost)).toBe(true);
		expect(Boolean(card.blocks.at(-1)!.ghost)).toBe(now.elapsed < 7 && now.planned < now.plan);
	});

	test("the chart's ends are its first Monday and yesterday", () => {
		expect(card.ends).toEqual([shortDate(stats.weeks[0]!.from), shortDate(addDays(stats.weeks[0]!.from, last))]);
	});

	test("the slider's words for a day", () => {
		const text = dayValueText(card.data, last);
		expect(text).toStartWith(`${longDate(addDays(stats.weeks[0]!.from, last))}, week of `);
		if (now.elapsed < 7) expect(text).toMatch(/(same days last week, )?\d of \d planned days so far$/);
		expect(dayValueText(card.data, 0)).toMatch(/\d of 5 planned days$/);
	});
});

describe("the week in progress", () => {
	const week = (from: string, w: Partial<Week> = {}) => ({
		from,
		to: addDays(from, 6),
		elapsed: 7,
		effort: 400,
		before: 400,
		hit: 4,
		planned: 5,
		plan: 5,
		...w,
	});
	const raw = (now: Partial<Week>) => ({
		username: "me",
		weeks: [week("2026-11-16", { effort: 600 }), week("2026-11-23", { effort: 300 }), week("2026-11-30", now)],
		days: Array.from({ length: 14 + (now.elapsed ?? 7) }, () => ({ chest: 1 })),
	});

	test("its Figure is like for like, and the slider says so", () => {
		const card = cardModel(getHevyStats(raw({ elapsed: 3, effort: 180, before: 200, hit: 2, planned: 2 })))!;
		expect(card.latest).toMatchObject({ num: "↓10%", day: 16 });
		expect(dayValueText(card.data, 16)).toBe(
			"Wed 2 Dec, week of 30 Nov – 6 Dec: effort down 10% on the same days last week, 2 of 2 planned days so far",
		);
		// A whole week still says the week before.
		expect(dayValueText(card.data, 13)).toBe(
			"Sun 29 Nov, week of 23 Nov – 29 Nov: effort down 25% on the week before, 4 of 5 planned days",
		);
		expect(card.ends).toEqual(["16 Nov", "2 Dec"]);
	});

	test("the solid block is what was done; the projection rises above it on the same scale", () => {
		const card = cardModel(getHevyStats(raw({ elapsed: 3, effort: 180, before: 200, hit: 2, planned: 2 })))!;
		// 180 × 5/2 = 450, under the 600 cap: the solid block is 180/600 of the chart, the ghost 450/600.
		const top = (d: string) => Math.min(...[...d.matchAll(/[\d.]+ ([\d.]+)/g)].map((m) => Number(m[1])));
		expect(30 - top(card.blocks.at(-1)!.d)).toBeLessThan(30 - top(card.blocks.at(-1)!.ghost!));
		expect(card.blocks.at(-1)!.colour).toBe("var(--hv-ramp-4)");
	});

	test("Tuesday morning: Monday alone, no planned day yet, the palest colour, the week before's projection", () => {
		const card = cardModel(getHevyStats(raw({ elapsed: 1, effort: 0, before: 0, hit: 0, planned: 0 })))!;
		expect(card.blocks.at(-1)!.colour).toBe("var(--hv-ramp-0)");
		expect(card.blocks.at(-1)!.ghost).toBeDefined();
		expect(card.latest.num).toBe("–");
		expect(dayValueText(card.data, 14)).toEndWith("0 of 0 planned days so far");
	});

	test("a file whose days would land on the wrong dates is refused whole", () => {
		const ok = raw({ elapsed: 3 });
		expect(getHevyStats(ok).weeks).toHaveLength(3);
		const refused = [
			{ ...ok, weeks: [ok.weeks[0], { ...ok.weeks[1], effort: "lots" }, ok.weeks[2]] }, // a bad number
			{ ...ok, weeks: [ok.weeks[0], {}, ok.weeks[2]] }, // no dates
			{ ...ok, weeks: [ok.weeks[0], week("2026-11-24"), ok.weeks[2]] }, // not a Monday
			{ ...ok, weeks: [ok.weeks[0], ok.weeks[2]], days: ok.days.slice(7) }, // a week missing between
			{ ...ok, weeks: [ok.weeks[0], { ...ok.weeks[1], elapsed: 6 }, ok.weeks[2]] }, // a past week not whole
			{ ...ok, weeks: [ok.weeks[0], ok.weeks[1], { ...ok.weeks[2], elapsed: 0 }], days: ok.days.slice(3) }, // no day
			{ ...ok, days: ok.days.slice(1) }, // a day short
			{ ...ok, days: [...ok.days.slice(1), null] }, // a day that is not one
		];
		for (const r of refused) {
			const stats = getHevyStats(r);
			expect(stats).toMatchObject({ username: "me", weeks: [], days: [] });
			expect(cardModel(stats)).toBeNull();
		}
		// A value that is not a number is dropped from its day; the day keeps its place.
		expect(getHevyStats({ ...ok, days: [{ chest: "hot", lats: 2 }, ...ok.days.slice(1)] }).days[0]).toEqual({ lats: 2 });
	});

	test("a broken file is an empty card, not a throw", () => {
		expect(getHevyStats(null)).toMatchObject({ username: "", weeks: [], days: [] });
		expect(cardModel(getHevyStats(null))).toBeNull();
	});
});
