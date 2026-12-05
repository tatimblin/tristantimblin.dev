import { describe, expect, test } from "bun:test";
import {
	CX,
	CY,
	halfRing,
	DS,
	CYL,
	f,
	P,
	layers,
	leadingZeros,
	milesAt,
	milesTick,
	milesTurn,
	DESIGN_W,
	R,
	RB,
	DAY_S,
	REVEAL_S,
	revealEnd,
	RING,
	SPEED_DY,
	RISE,
	speedTick,
	speedTurn,
	splitAt,
	milesRange,
	spring,
	TH,
	tickEnds,
	turns,
	U,
	VIEW_H,
	wheelPos,
} from "./dial";

// Half a body's height, in units of its width (208 units), and its px per
// unit: a desktop card's (208 × 167px), a 500px phone's (216 × 175), a 390px
// phone's (165 × 124) and a 360px one's (150 × 109). A taller one (the
// two-column grid's) is met by scaling the dial up (BikeStats.astro --bw-k).
const BODIES = [
	[208, 167],
	[216, 175],
	[165, 124],
	[150, 109],
].map(([w, h]) => ({ half: (h! / w!) * 104, k: w! / 208 }));

describe("the fit", () => {
	test("the band runs off the top and bottom: its inner edge is past both", () => {
		for (const { half } of BODIES) expect(RB).toBeGreaterThan(half + 1);
	});

	test("the ghost circle crosses the top and bottom edges at least 8px inside the right edge", () => {
		for (const { half, k } of BODIES) expect(CX + Math.sqrt(RB ** 2 - half ** 2)).toBeLessThan(DESIGN_W - 8 / k);
	});

	test("the speed readout clears the speed ring's ticks and numerals, however it is turned", () => {
		// "10.5 MPH": ~18.5 units either side at its widest (a phone's 6px floor),
		// 4.5 up and down; the numerals reach ~4 units in from their centre.
		const corner = Math.hypot(18.5, SPEED_DY + 4.5);
		expect(corner).toBeLessThan(RING.n - 4);
		expect(corner).toBeLessThan(RING.long);
	});

	test("the miles numerals stay inside the left edge", () => {
		// "1.5k" at 7 units, ~0.6em a glyph, its centre R + 21 out: at 9 o'clock it
		// reaches half its width further.
		expect(CX - (R + 21) - (4 * 0.6 * 7) / 2).toBeGreaterThan(0);
	});

	test("the whole circle fits the SVG, so only the body clips it", () => {
		expect(CY - R - 21 - 7).toBeGreaterThan(0);
		expect(CY + R + 21 + 7).toBeLessThan(VIEW_H);
	});
});

describe("the split", () => {
	const total = 1711.6;

	test("rests at 9 o'clock, rising from RISE° below it at 0 miles", () => {
		expect(splitAt(total, total)).toBe(TH);
		expect(splitAt(0, total)).toBe(TH - RISE);
	});

	test("each scale's turn puts the reading at the split", () => {
		for (const mi of [0, 400, 1200, total]) {
			const a = splitAt(mi, total);
			expect(TH + mi * U + milesTurn(mi, total)).toBeCloseTo(a, 9);
			expect(TH + 11 * DS + speedTurn(11, mi, total)).toBeCloseTo(a, 9);
		}
	});

	test("the activated ticks: every 100 mi, every half mph in 0–20", () => {
		expect(milesTick(1711.6)).toBe(1700);
		expect(milesTick(1750)).toBe(1800);
		expect(speedTick(11.04)).toBe(11);
		expect(speedTick(11.3)).toBe(11.5);
		expect(speedTick(27)).toBe(20);
	});

	test("an activated short tick grows 50%; a long one keeps its length", () => {
		const len = ([r0, r1]: number[]) => Math.abs(r1! - r0!);
		expect(len(tickEnds("m", 1700, true)) / len(tickEnds("m", 1700, false))).toBeCloseTo(1.5, 6);
		expect(len(tickEnds("s", 10.5, true)) / len(tickEnds("s", 10.5, false))).toBeCloseTo(1.5, 6);
		expect(len(tickEnds("s", 11, true)) / len(tickEnds("s", 11, false))).toBeCloseTo(1.5, 6);
		expect(tickEnds("m", 1500, true)).toEqual(tickEnds("m", 1500, false));
		expect(tickEnds("s", 12, true)).toEqual(tickEnds("s", 12, false));
	});

	test("a speed tick without a numeral is half as long as one with, from the same baseline", () => {
		const len = ([r0, r1]: number[]) => Math.abs(r1! - r0!);
		for (const v of [0.5, 1, 3, 11, 19.5]) {
			expect(len(tickEnds("s", v, false))).toBeCloseTo(len(tickEnds("s", 12, false)) / 2, 6);
			expect(tickEnds("s", v, false)[0]).toBe(tickEnds("s", 12, false)[0]);
		}
	});
});

describe("the layers", () => {
	const L = layers(1711.6);

	test("0–20 mph, a tick a half (a path each for the long and the short); numerals every 4, and k numerals for miles", () => {
		const segs = (cls: string) => L.speed.match(new RegExp(`d="([^"]*)" class="${cls}"`))![1]!.match(/M/g)!.length;
		expect(segs("st M")).toBe(6);
		expect(segs("st m")).toBe(35);
		expect(L.speed.match(/class="sn"/g)).toHaveLength(6);
		expect(L.miles).toContain(">1.5k<");
		expect(L.miles).toContain(">2k<");
		expect(L.track).toContain(">MILES<");
		expect(L.track).not.toContain("MPH"); // the speed readout is HTML, under the pill
		expect(Object.values(L).join()).not.toContain("arrow"); // no ◀
	});

	test("the activated ticks' turns put each on its scale's tick at the reading", () => {
		// The miles scale's 1700 tick sits at TH + 1700U + milesTurn; the
		// activated short tick is drawn at 100 and turned by actM.
		const t = turns(1711.6, 11.04, 1711.6);
		expect(t.mLong).toBe(false);
		expect(TH + 100 * U + t.actM).toBeCloseTo(TH + 1700 * U + t.miles, 9);
		expect(t.sLong).toBe(false); // 11 has no numeral
		expect(TH + 0.5 * DS + t.actS).toBeCloseTo(TH + 11 * DS + t.speed, 9);
		const numbered = turns(1711.6, 12.1, 1711.6);
		expect(numbered.sLong).toBe(true);
		expect(TH + numbered.actS).toBeCloseTo(TH + 12 * DS + numbered.speed, 9);
		// At rest the split is at 9 o'clock, so the ridden edge is unturned.
		expect(t.split).toBe(0);
		const half = turns(1711.6, 11.3, 1711.6);
		expect(half.sLong).toBe(false);
		expect(TH + 0.5 * DS + half.actS).toBeCloseTo(TH + 11.5 * DS + half.speed, 9);
	});

	test("the ridden violet is a half-ring ending at the split, so clipped to the left half it is the band from 6 to 9 o'clock", () => {
		expect(L.lit).toStartWith(`<path class="lit" d="${halfRing(RB, R, 0)}"/>`);
	});
});

describe("the miles scale", () => {
	// The tallest body shows ±47° round the split: ±590 mi.
	const shown = 47 / U;

	test("runs past the lifetime miles by more than a body shows", () => {
		for (const total of [0, 1711.6, 4000, 9000]) expect(milesRange(total)[1]).toBeGreaterThan(total + shown);
		expect(layers(1711.6).miles).toContain(">2k<");
		expect(layers(6000).miles).toContain(">6.5k<");
	});

	test("never wraps round onto itself: less than a turn, however far the miles go", () => {
		for (const total of [1711.6, 4000, 9000]) {
			const [from, top] = milesRange(total);
			expect((top - from) * U).toBeLessThan(360);
			expect(from % 100).toBe(0);
		}
		expect(milesRange(1711.6)).toEqual([0, 2400]);
	});
});

describe("the speed's spring", () => {
	test("settles on its target in a slow frame's step as in a fast one's", () => {
		for (const dt of [1 / 120, 1 / 15, 0.25]) {
			let [x, v] = [0, 0];
			for (let t = 0; t < 2; t += dt) [x, v] = spring(x, v, 11, dt);
			expect(x).toBeCloseTo(11, 2);
			expect(Math.abs(v)).toBeLessThan(0.02);
		}
	});
});

describe("the odometer", () => {
	test("settled, each wheel on its digit", () => {
		expect(wheelPos(1711.6, true)).toEqual([0, 1, 7, 1, 1, 6]);
	});

	test("the wheels above carry as the tenths roll past 9", () => {
		const p = wheelPos(9.95);
		expect(p[5]).toBeCloseTo(9.5, 6);
		expect(p[4]).toBeCloseTo(9.5, 6); // the ones: half-way from 9 to 10
		expect(p[3]).toBeCloseTo(0.5, 6); // so the tens too, from 0 to 1
		expect(p[2]).toBe(0);
	});

	test("the speed's: two whole-mph wheels and a tenth", () => {
		expect(wheelPos(11.04, true, 3)).toEqual([1, 1, 0]);
		expect(leadingZeros(11.04, 3)).toBe(0);
		expect(wheelPos(9.4, true, 3)).toEqual([0, 9, 4]);
		expect(leadingZeros(9.4, 3)).toBe(1);
	});

	test("ghosts the leading zeros", () => {
		expect(leadingZeros(1711.6)).toBe(1);
		expect(leadingZeros(148.3)).toBe(2);
		expect(leadingZeros(0)).toBe(4);
	});
});

describe("the entrance's clock", () => {
	test("from 0 to the total, rising all the way, through the record's start early", () => {
		let last = -1;
		for (let t = 0; t <= REVEAL_S; t += 0.05) {
			const m = milesAt(t, 1711.6, 937.6);
			expect(m).toBeGreaterThanOrEqual(last);
			last = m;
		}
		expect(milesAt(0, 1711.6, 937.6)).toBe(0);
		expect(milesAt(REVEAL_S * 0.15, 1711.6, 937.6)).toBeCloseTo(937.6, 6);
		expect(milesAt(REVEAL_S, 1711.6, 937.6)).toBeCloseTo(1711.6, 6);
	});

	test("then the recent days, one at a time: each ride rolls on and rests, a day off just rests", () => {
		const recent = [2, 0, 3.5];
		expect(revealEnd(recent)).toBeCloseTo(REVEAL_S + 3 * DAY_S, 9);
		expect(revealEnd([0, 0, 0])).toBe(REVEAL_S); // nothing ridden: no tail to wait for
		// the main run settles where the recent days begin
		expect(milesAt(REVEAL_S, 1711.6, 937.6, recent)).toBeCloseTo(1706.1, 6);
		// each day ends on its own total, and holds through its rest
		expect(milesAt(REVEAL_S + DAY_S * 0.99, 1711.6, 937.6, recent)).toBeCloseTo(1708.1, 6);
		expect(milesAt(REVEAL_S + DAY_S * 1.5, 1711.6, 937.6, recent)).toBeCloseTo(1708.1, 6);
		expect(milesAt(revealEnd(recent), 1711.6, 937.6, recent)).toBeCloseTo(1711.6, 6);
		let last = -1;
		for (let t = 0; t <= revealEnd(recent) + 0.1; t += 0.01) {
			const m = milesAt(t, 1711.6, 937.6, recent);
			expect(m).toBeGreaterThanOrEqual(last - 1e-9);
			last = m;
		}
	});
});

describe("the violet's paving", () => {
	test("a cut where each month began, within the scale and short of the total", () => {
		const cut = (miles: string) => miles.match(/<path d="([^"]*)" class="cut"/)?.[1] ?? "";
		const L = layers(1711.6, [937.6, 1000, 1711.6, 1800]);
		expect(cut(L.miles).match(/M/g)).toHaveLength(2);
		expect(L.miles).toContain(`stroke="url(#${CYL.track})"`);
		expect(cut(layers(1711.6).miles)).toBe("");
	});
});

describe("the long days", () => {
	test("a sliver a long day within the record, never narrower than a hairline", () => {
		const L = layers(1711.6, [], [
			[1000, 1009.5],
			[1500, 1506],
			[1711, 1718], // past the total: not shown
		]);
		expect(L.deep.match(/Z/g)).toHaveLength(2);
		// widened, a sliver still stops at the total: the split, at rest
		const last = layers(1711.6, [], [[1705.1, 1711.6]]).deep;
		const end = last.match(/A[\d.]+ [\d.]+ 0 0 1 ([\d.-]+) ([\d.-]+)/)!;
		expect([+end[1]!, +end[2]!]).toEqual(P(R, TH + 1711.6 * U).map((n) => +f(n)));
		expect(L.deep).toContain('class="deep"');
		expect(layers(1711.6).deep).toBe("");
	});
});
