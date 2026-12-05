import { describe, expect, test } from "bun:test";
import {
	CX,
	CY,
	halfRing,
	DS,
	layers,
	leadingZeros,
	milesAt,
	milesTick,
	milesTurn,
	R,
	RB,
	REVEAL_S,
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

// The tallest body the dial must cover, as units (a tablet's: 0.86 of its width).
const TALLEST = 0.86 * 208;

describe("the band", () => {
	test("runs off the top and bottom of every body: its inner edge is past both", () => {
		expect(RB).toBeGreaterThan(TALLEST / 2);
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
		expect(tickEnds("m", 1500, true)).toEqual(tickEnds("m", 1500, false));
		expect(tickEnds("s", 11, true)).toEqual(tickEnds("s", 11, false));
	});
});

describe("the layers", () => {
	const L = layers(1711.6);

	test("0–20 mph, a tick a half (a path each for the long and the short); numerals every 4, and k numerals for miles", () => {
		const segs = (cls: string) => L.speed.match(new RegExp(`d="([^"]*)" class="${cls}"`))![1]!.match(/M/g)!.length;
		expect(segs("st M")).toBe(21);
		expect(segs("st m")).toBe(20);
		expect(L.speed.match(/class="sn"/g)).toHaveLength(6);
		expect(L.miles).toContain(">1.5k<");
		expect(L.miles).toContain(">2k<");
		expect(L.track).toContain(">MILES<");
		expect(L.track).toContain(">MPH<");
	});

	test("the activated ticks' turns put each on its scale's tick at the reading", () => {
		// The miles scale's 1700 tick sits at TH + 1700U + milesTurn; the
		// activated short tick is drawn at 100 and turned by actM.
		const t = turns(1711.6, 11.04, 1711.6);
		expect(t.mLong).toBe(false);
		expect(TH + 100 * U + t.actM).toBeCloseTo(TH + 1700 * U + t.miles, 9);
		expect(t.sLong).toBe(true);
		expect(TH + t.actS).toBeCloseTo(TH + 11 * DS + t.speed, 9);
		// At rest the split is at 9 o'clock, so the arrow and the ridden edge are unturned.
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
});
