import { describe, expect, test } from "bun:test";
import { Ledger, memoryStore, RESERVATION_TTL_MS } from "./ledger";
import { capMicros, costMicros, priceOf, PRICES, TURN_ESTIMATE_MICROS, utcDay } from "./pricing";

describe("pricing", () => {
	test("Sonnet 5.5: each kind of token at its own rate", () => {
		// 1M of each: $2 in + $10 out + $2.50 cache write + $0.10 cache read.
		const M = 1_000_000;
		expect(costMicros("claude-sonnet-5-5", { input_tokens: M })).toBe(2_000_000);
		expect(costMicros("claude-sonnet-5-5", { output_tokens: M })).toBe(10_000_000);
		expect(costMicros("claude-sonnet-5-5", { cache_creation_input_tokens: M })).toBe(2_500_000);
		expect(costMicros("claude-sonnet-5-5", { cache_read_input_tokens: M })).toBe(100_000);
	});
	test("a typical turn: a cached prefix read, a little new input, a short reply", () => {
		// 3,000 read at $0.10, 400 in at $2, 60 out at $10: 300 + 800 + 600.
		expect(costMicros("claude-sonnet-5-5", { cache_read_input_tokens: 3000, input_tokens: 400, output_tokens: 60, cache_creation_input_tokens: 0 })).toBe(1700);
	});
	test("Haiku 5.5 is twenty times cheaper", () => {
		const u = { input_tokens: 10_000, output_tokens: 1_000 };
		expect(costMicros("claude-haiku-5-5", u) * 20).toBe(costMicros("claude-sonnet-5-5", u));
	});
	test("null counts are zero; fractions round up", () => {
		expect(costMicros("claude-sonnet-5-5", { input_tokens: null, output_tokens: null })).toBe(0);
		expect(costMicros("claude-haiku-5-5", { input_tokens: 1 })).toBe(1);
	});
	test("an unknown model is priced at the dearest rates known", () => {
		expect(priceOf("claude-something-new")).toEqual({ input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.2 });
		expect(priceOf(null)).toEqual(priceOf("claude-something-new"));
		expect(PRICES["claude-sonnet-5-5"].cacheWrite).toBe(PRICES["claude-sonnet-5-5"].input * 1.25);
	});
	test("the turn estimate is a ceiling: 4 steps of a 12K prompt written to cache and 2K out", () => {
		expect(TURN_ESTIMATE_MICROS).toBe(200_000);
	});
	test("DAILY_BUDGET_USD", () => {
		expect(capMicros(undefined)).toBe(2_000_000);
		expect(capMicros("")).toBe(2_000_000);
		expect(capMicros("junk")).toBe(2_000_000);
		expect(capMicros("-1")).toBe(2_000_000);
		expect(capMicros("0")).toBe(0);
		expect(capMicros("0.5")).toBe(500_000);
		expect(capMicros("10")).toBe(10_000_000);
	});
});

describe("the ledger", () => {
	const NOON = Date.UTC(2026, 11, 12, 12);
	const setup = (cap = 1_000_000, start = NOON) => {
		let now = start;
		const store = memoryStore();
		const ledger = new Ledger(store, cap, () => now);
		return { store, ledger, at: (t: number) => (now = t), tick: (ms: number) => (now += ms) };
	};

	test("reserve, then settle with the real cost", () => {
		const { ledger } = setup();
		expect(ledger.reserve("a", 200_000)).toEqual({ ok: true, id: "a", remainingMicros: 800_000 });
		expect(ledger.status()).toMatchObject({ day: "2026-12-12", spentMicros: 0, reservedMicros: 200_000, remainingMicros: 800_000 });
		expect(ledger.settle("a", 12_345)).toEqual({ settled: true, remainingMicros: 987_655 });
		expect(ledger.status()).toMatchObject({ spentMicros: 12_345, reservedMicros: 0 });
	});
	test("settling twice, or an id never reserved, changes nothing", () => {
		const { ledger } = setup();
		ledger.reserve("a", 200_000);
		ledger.settle("a", 10_000);
		expect(ledger.settle("a", 10_000)).toEqual({ settled: false, remainingMicros: 990_000 });
		expect(ledger.settle("nope", 10_000).settled).toBe(false);
		expect(ledger.status().spentMicros).toBe(10_000);
	});
	test("reserving the same id twice holds it once", () => {
		const { ledger } = setup();
		ledger.reserve("a", 200_000);
		expect(ledger.reserve("a", 200_000)).toEqual({ ok: true, id: "a", remainingMicros: 800_000 });
		expect(ledger.status().reservedMicros).toBe(200_000);
	});
	test("refused once the spend and open reservations leave no room for the estimate", () => {
		const { ledger } = setup();
		ledger.reserve("a", 200_000);
		ledger.settle("a", 850_000);
		expect(ledger.reserve("b", 200_000)).toEqual({ ok: false, id: "b", remainingMicros: 150_000 });
		expect(ledger.status().reservedMicros).toBe(0);
	});
	test("a cap of 0 refuses everything", () => {
		const { ledger } = setup(0);
		expect(ledger.reserve("a", 1).ok).toBe(false);
		expect(ledger.reserve("b", 0).ok).toBe(false);
	});
	test("concurrent turns: never more admitted than the cap holds, so spend stays under it", () => {
		const { ledger } = setup(1_000_000);
		const admitted = Array.from({ length: 20 }, (_, i) => ledger.reserve(`t${i}`, 200_000)).filter((r) => r.ok);
		expect(admitted).toHaveLength(5);
		for (const r of admitted) ledger.settle(r.id, 200_000);
		expect(ledger.status().spentMicros).toBe(1_000_000);
		// Turns that cost more than their estimate overshoot by the excess of
		// those in flight, never by a new turn's.
		const { ledger: l2 } = setup(1_000_000);
		const in2 = Array.from({ length: 20 }, (_, i) => l2.reserve(`t${i}`, 200_000)).filter((r) => r.ok);
		for (const r of in2) l2.settle(r.id, 250_000);
		expect(l2.status().spentMicros).toBe(1_250_000);
		expect(l2.reserve("late", 200_000).ok).toBe(false);
	});
	test("a reservation that never settles expires, charged in full, on the next call", () => {
		const { ledger, tick } = setup();
		ledger.reserve("lost", 200_000);
		tick(RESERVATION_TTL_MS - 1);
		expect(ledger.status()).toMatchObject({ spentMicros: 0, reservedMicros: 200_000 });
		tick(1);
		expect(ledger.status()).toMatchObject({ spentMicros: 200_000, reservedMicros: 0 });
		// A late settle doesn't charge it again.
		expect(ledger.settle("lost", 5_000).settled).toBe(false);
		expect(ledger.status().spentMicros).toBe(200_000);
	});
	test("midnight UTC starts a new day at 0; a turn reserved before it is charged to its own day", () => {
		const { ledger, store, at } = setup(1_000_000, Date.UTC(2026, 11, 12, 23, 59, 59));
		ledger.reserve("a", 200_000);
		ledger.reserve("b", 200_000);
		ledger.settle("a", 900_000);
		expect(ledger.reserve("c", 200_000).ok).toBe(false);
		at(Date.UTC(2026, 11, 13, 0, 0, 1));
		expect(ledger.status()).toMatchObject({ day: "2026-12-13", spentMicros: 0, reservedMicros: 0, remainingMicros: 1_000_000 });
		expect(ledger.reserve("c", 200_000).ok).toBe(true);
		ledger.settle("b", 50_000);
		expect(store.spent("2026-12-12")).toBe(950_000);
		expect(ledger.status().spentMicros).toBe(0);
	});
	test("old days are pruned", () => {
		const { ledger, store, at } = setup();
		ledger.reserve("a", 10);
		ledger.settle("a", 10);
		at(NOON + 40 * 86_400_000);
		ledger.status();
		expect(store.days.has("2026-12-12")).toBe(false);
	});
	test("utcDay", () => {
		expect(utcDay(Date.UTC(2026, 11, 31, 23, 59, 59, 999))).toBe("2026-12-31");
		expect(utcDay(Date.UTC(2027, 0, 1))).toBe("2027-01-01");
	});
});
