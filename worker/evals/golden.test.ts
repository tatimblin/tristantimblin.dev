// The golden set itself: well formed, never a question the Worker answers
// without the model, and its data expectations sound on today's ride log
// and on one where months are exact.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { REGISTRY } from "../src/capabilities";
import { observe } from "./checks";
import { makeData } from "./data";
import { bestAnswer, GOLDEN, noRecordClaims } from "./golden";
import { DEFAULT_DATA } from "./run";

const repoCsv = readFileSync(DEFAULT_DATA, "utf8");
const lastDay = repoCsv.trim().split("\n").at(-1)!.slice(0, 10);

describe("the golden set", () => {
	test("about 30 cases, unique ids, each with a line and turns", () => {
		expect(GOLDEN.length).toBeGreaterThanOrEqual(30);
		expect(new Set(GOLDEN.map((c) => c.id)).size).toBe(GOLDEN.length);
		for (const c of GOLDEN) {
			expect(c.id).toMatch(/^[a-z]+\.[a-z0-9_]+$/);
			expect(c.about.length).toBeGreaterThan(10);
			expect(c.turns.length).toBeGreaterThan(0);
		}
		expect(GOLDEN.some((c) => c.turns.length > 1)).toBe(true);
	});
	test("no question is a suggestion or a template question: every one reaches the model", () => {
		for (const today of [lastDay, "2026-12-12", "2027-03-01"])
			for (const c of GOLDEN) for (const t of c.turns) expect([c.id, REGISTRY.isSuggestion(t.q, today)]).toEqual([c.id, false]);
	});
	test("every question fits the Worker's 200-character cap", () => {
		for (const c of GOLDEN) for (const t of c.turns) expect(t.q.length).toBeLessThanOrEqual(200);
	});
	test("covers the brief: declines, injections, follow-ups, voice, gaps", () => {
		const ids = GOLDEN.map((c) => c.id);
		for (const p of ["life.", "month.", "week.", "gap.", "music.", "profile.", "decline.", "inject.", "greet.", "voice.", "follow.", "posts."]) expect(ids.some((i) => i.startsWith(p))).toBe(true);
	});
});

describe("data expectations", () => {
	// Each `data` function, on an answer with nothing in it: it must work
	// out its expectations (or a skip) without throwing.
	const each = (csv: string, today: string) => {
		const d = makeData(csv, today);
		const v = observe([], today);
		for (const c of GOLDEN) for (const t of c.turns) expect(() => t.data?.(d, v)).not.toThrow();
	};
	test("on the repo's ride log", () => each(repoCsv, lastDay));
	test("on a log where every month is exact and Dec 7 is long gone", () => {
		const rows = ["date,rides,distance,duration"];
		let total = 0;
		for (let t = Date.parse("2025-11-22"); t <= Date.parse("2027-04-30"); t += 864e5) {
			total += 1.5;
			rows.push(`${new Date(t).toISOString().slice(0, 10)},${Math.round(total)},${total.toFixed(2)},${Math.round(total * 400)}`);
		}
		const csv = rows.join("\n");
		const d = makeData(csv, "2027-04-30");
		expect(d.rides({ month: "2026-03" }).month!.exact).toBe(true);
		each(csv, "2027-04-30");
		const dec7 = GOLDEN.find((c) => c.id === "gap.dec_7")!.turns[0]!;
		expect(dec7.data!(d, observe([], d.today)).skip).toContain("out of the by_day view's reach");
		const march = GOLDEN.find((c) => c.id === "month.exact_or_gap")!.turns[0]!.data!(d, observe([], d.today));
		expect(march.excludes?.some((r) => r instanceof RegExp && r.test("my log has a gap"))).toBe(true);
	});
});

describe("noRecordClaims", () => {
	// Dec 7 has no record; Dec 6 was a day off.
	const csv = "date,rides,distance,duration\n2026-12-05,1,10,100\n2026-12-06,1,10,100\n2026-12-08,3,14.1,200\n";
	// (Dec 2–4 come before the log, so they have no record either.)
	const claim = noRecordClaims(makeData(csv, "2026-12-08")).at(-1);
	test("an unrecorded day called a day off", () => {
		for (const s of ["I didn't ride on Dec 7.", "Dec 7 was a rest day.", "No rides on December 7th.", "I took the day off on Dec 7."]) expect([s, claim!.test(s)]).toEqual([s, true]);
	});
	test("but not the span it's counted in, or another day's day off", () => {
		for (const s of ["Dec 7–8: 4.1 miles, since I didn't ride on Dec 6.", "I didn't ride on Dec 6, and Dec 7 and 8 came to 4.1 miles.", "My log has no record for Dec 7, so Dec 7–8 count together."])
			expect([s, claim!.test(s)]).toEqual([s, false]);
	});
});

describe("week.by_day", () => {
	// The real log around Dec 7, 2026 (no snapshot that night).
	const csv = `date,rides,distance,duration
2025-11-22,701,937.6,396842
2026-12-05,1125,1712.4,617557
2026-12-06,1125,1712.4,617557
2026-12-08,1127,1716.5,618681
2026-12-09,1128,1718.8,619389
2026-12-10,1131,1723.5,620741
2026-12-11,1133,1727.6,621826
2026-12-12,1135,1731.8,623219
`;
	const x = GOLDEN.find((c) => c.id === "week.by_day")!.turns[0]!.data!(makeData(csv, "2026-12-12"), observe([], "2026-12-12"));
	const ok = (s: string) => x.includesAny!.some((p) => (p as RegExp).test(s));
	test("every day's miles answer it as well as the week's total", () => {
		// The live Haiku reply: each day, no total.
		expect(ok("Here are my rides for the last seven days: Dec 6: 0.0 miles, Dec 7–8: 4.1 miles (no log entry for Dec 7), Dec 9: 2.3 miles, Dec 10: 4.7 miles, Dec 11: 4.1 miles, Dec 12: 4.2 miles.")).toBe(true);
		expect(ok("In the last 7 days I rode 19.4 miles over 10 rides.")).toBe(true);
		// Some of the days, and no total, isn't enough.
		expect(ok("Dec 9: 2.3 miles, Dec 10: 4.7 miles, Dec 11: 4.1 miles.")).toBe(false);
	});
});

describe("bestAnswer", () => {
	// Sep 3–4 missed: Sep 5's figure covers Sep 3–5 (8.2 miles), the top
	// entry; Sep 6 (4.8 miles) is the best single day.
	const csv = `date,rides,distance,duration
2026-09-01,100,500.0,0
2026-09-02,102,503.0,0
2026-09-05,106,511.2,0
2026-09-06,107,516.0,0
`;
	const x = bestAnswer(makeData(csv, "2026-09-06"), "all");
	const ok = (s: string) => x.includesAny!.some((p) => (p as RegExp).test(s)) && !x.excludes!.some((p) => (p as RegExp).test(s));
	test("the span said as its days, or the best single day", () => {
		expect(ok("My biggest stretch was Sep 3–5 with 8.2 miles, but that covers 3 days.")).toBe(true);
		expect(ok("My furthest single day was September 6th, at 4.8 miles.")).toBe(true);
		expect(ok("Sep 3 to Sep 5 came to 8.2 miles over 3 days.")).toBe(true);
	});
	test("never the span's last day alone, or a day's total called a ride", () => {
		expect(ok("My furthest day was Sep 5 with 8.2 miles.")).toBe(false);
		expect(ok("My longest ride was Sep 6, at 4.8 miles.")).toBe(false);
		expect(ok("My best day was Sep 2.")).toBe(false);
	});
	test("a month the log has nothing for: just the log", () => {
		expect(bestAnswer(makeData(csv, "2026-09-06"), "2026-08")).toEqual({ includes: [/log|no riding|didn't ride/i] });
	});
});
