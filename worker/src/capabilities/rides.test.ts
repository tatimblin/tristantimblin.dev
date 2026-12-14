import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { REGISTRY } from ".";
import { ungrounded } from "../ai/grounding";
import { monthsSince } from "@whois/chat-protocol/format";
import { parseRides } from "@whois/domain/bike-rules";
import { memoryLoader } from "../core/source";
import { ridesOf, testLoader } from "../../test-support/data-stub";
import { bikeRides, EARLIEST_MONTH, rideMonths, ridesText, weekSpans, weekText, weekTotals } from "./rides";

// The real log's shape around Dec 7, 2026: no snapshot that night, so Dec 8's
// row carries both days' riding.
const CSV = `date,rides,distance,duration
2025-11-22,701,937.6,396842
2026-12-05,1125,1712.4,617557
2026-12-06,1125,1712.4,617557
2026-12-08,1127,1716.5,618681
2026-12-09,1128,1718.8,619389
2026-12-10,1131,1723.5,620741
2026-12-11,1133,1727.6,621826
2026-12-12,1135,1731.8,623219
`;
/** The repo's ride log. */
const DEFAULT_CSV = new URL("../../../src/data/bike-stats.csv", import.meta.url);
const r = ridesOf(parseRides(CSV))!;
const cap = bikeRides as unknown as {
	toWidget: (r: unknown, input: { view: string }) => { data: { items: { label: string; value?: string; detail?: string }[]; caption?: string } };
	toModel: (r: unknown) => Record<string, any>;
	facts: (r: unknown) => (string | number)[];
};
/** The real log around its Sep 15–30, 2026 gap and Nov 30 (no snapshot either). */
const GAPS = `date,rides,distance,duration
2025-11-22,701,937.6283337570001,396842
2026-09-14,1038,1551.353363602,571451
2026-10-01,1060,1594.5193856009998,583360
2026-10-31,1090,1648.6128380060002,599693
2026-11-01,1090,1648.6128380060002,599693
2026-11-29,1119,1703.19655213,614415
2026-12-01,1120,1705.1563562640001,614990
2026-12-12,1135,1731.803851599,623219
`;
const sources = (input: { view?: string } = {}) => [...cap.facts(r).map(String), ridesText(r, input)];

describe("a night the log missed", () => {
	test("the list folds it into the next day as a range, never a day off", () => {
		const w = cap.toWidget(r, { view: "by_day" });
		expect(w.data.items).toEqual([
			{ label: "Dec 6", value: "·" },
			{ label: "Dec 7–8", value: "4.1 mi", detail: "2 days" },
			{ label: "Dec 9", value: "2.3 mi" },
			{ label: "Dec 10", value: "4.7 mi" },
			{ label: "Dec 11", value: "4.1 mi" },
			{ label: "Dec 12", value: "4.2 mi" },
		]);
		// The week is still the log's change over it.
		expect(w.data.caption).toBe("19.4 mi in all");
	});
	test("the sentence says which day has no record", () => {
		expect(weekText(r)).toBe(
			"In the last 7 days I rode 19.4 miles over 10 rides, the most on Dec 10 with 4.7 miles. My log has no record for Dec 7, so Dec 7–8 is counted together.",
		);
	});
	test("a range grounds", () => {
		expect(ungrounded("I rode 4.1 miles over Dec 7–8 and 19.4 in the last 7 days.", sources({ view: "by_day" }))).toEqual([]);
		expect(ungrounded("Dec 7 and 8 together came to 4.1 miles over 2 days.", sources())).toEqual([]);
	});
	test("the model is told the gap is unknown, not a day off", () => {
		const m = cap.toModel(r);
		expect(m.week[1]).toEqual({ date: "2026-12-08", from: "2026-12-07", miles: expect.any(Number), rides: 2 });
		expect(m.week.map((d: { date: string }) => d.date)).not.toContain("2026-12-07");
		expect(m.last7Days).toMatchObject({ rides: 10, daysOff: 1, noRecord: ["2026-12-07"] });
		expect(m.note).toContain("NOT days off");
	});
	test("no gap, no note", () => {
		const full = ridesOf(parseRides(CSV.replace("2026-12-08,", "2026-12-07,1126,1714.0,618000\n2026-12-08,")))!;
		expect(full.week.every((d) => d.known && !d.from)).toBe(true);
		expect(cap.toModel(full).note).toBeUndefined();
		expect(weekText(full)).not.toContain("no record");
	});
});

describe("the month a question can name", () => {
	const TODAY = "2026-12-12";
	test("from a year before the log through this month, newest first", () => {
		const months = rideMonths(TODAY);
		expect(EARLIEST_MONTH).toBe("2024-11");
		expect(months[0]).toBe("2026-12");
		expect(months.at(-1)).toBe("2024-11");
		expect(months).toHaveLength(26);
		expect(months).toEqual([...months].sort().reverse());
		const enumOf = (today: string) =>
			(REGISTRY.tools(today).find((t) => t.name === "rides")!.input_schema.properties as Record<string, { enum: string[] }>).month!.enum;
		expect(enumOf(TODAY)).toEqual(["all", ...months]);
		// The same all month, so the prompt cache holds.
		expect(enumOf("2026-12-01")).toEqual(enumOf("2026-12-31"));
	});
	test("a month before the log reaches the tool and gets an honest answer", () => {
		expect(REGISTRY.call("rides", { month: "2025-06" }, TODAY)).toEqual({ name: "rides", input: { month: "2025-06", view: "total", weeks_ago: 0 } });
		expect(REGISTRY.call("rides", { month: "2024-10" }, TODAY)).toBeNull();
		expect(REGISTRY.call("rides", { month: "2027-01" }, TODAY)).toBeNull();
		const june = ridesOf(parseRides(CSV), { month: "2025-06" });
		expect(ridesText(june, { month: "2025-06" })).toStartWith("My ride log only starts on November 22, 2025, so I can't see June 2025.");
	});
	test("monthsSince", () => {
		expect(monthsSince("2025-02-10", "2024-11")).toEqual(["2025-02", "2025-01", "2024-12", "2024-11"]);
		expect(monthsSince("2024-11-01", "2024-11")).toEqual(["2024-11"]);
	});
});

describe("a month the log's gaps spill over", () => {
	const at = (month: string) => ridesOf(parseRides(GAPS), { month })!;
	const oct = at("2026-10");
	const nov = at("2026-11");
	test("October is measured from Sep 15, and says so", () => {
		expect(oct.month).toMatchObject({ from: "2026-09-15", rides: 52, exact: false });
		expect(ridesText(oct, { month: "2026-10" })).toBe(
			"I can't count October 2026 exactly: my log has a gap across its start. From September 15 to October 31, 2026 I rode 97.3 miles over 52 rides.",
		);
		const w = cap.toWidget(oct, { view: "total" });
		expect(w.data.caption).toBe("covers Sep 15 – Oct 31: gaps in my log");
	});
	test("November stops at its last snapshot, Nov 29", () => {
		expect(ridesText(nov, { month: "2026-11" })).toBe(
			"I can't count November 2026 exactly: my log has a gap across its end. From November 1 to November 29, 2026 I rode 54.6 miles over 29 rides.",
		);
		expect(cap.toWidget(nov, { view: "total" }).data.caption).toBe("covers Nov 1 – Nov 29: gaps in my log");
	});
	test("the model gets the span and is told not to compare months as exact", () => {
		const m = cap.toModel(oct);
		expect(m.month.covers).toEqual({ from: "2026-09-15", to: "2026-10-31" });
		expect(m.note).toContain("NOT exactly October 2026");
		expect(m.note).toContain("never compare it with another month");
	});
	test("the span's dates ground", () => {
		const src = [...cap.facts(oct).map(String), ridesText(oct, { month: "2026-10" })];
		expect(ungrounded("From Sep 15 to Oct 31 I rode 97.3 miles over 52 rides.", src)).toEqual([]);
		expect(ungrounded("Sep 15 – Oct 31: 97.3 miles.", src)).toEqual([]);
	});
	test("an exact month says just the month", () => {
		const full = ridesOf(parseRides(GAPS.replace("2026-11-29,", "2026-11-30,")), { month: "2026-11" })!;
		expect(full.month!.exact).toBe(true);
		expect(ridesText(full, { month: "2026-11" })).toBe("In November 2026 I rode 54.6 miles over 29 rides.");
		expect(cap.toWidget(full, { view: "total" }).data.caption).toBeUndefined();
		expect(cap.toModel(full).month.covers).toEqual({ from: "2026-11-01", to: "2026-11-30" });
	});
	test("this month, still running, says so", () => {
		const dec = ridesOf(parseRides(GAPS.replace("2026-11-29,", "2026-11-30,")), { month: "2026-12" })!;
		expect(ridesText(dec, { month: "2026-12" })).toBe("So far in December 2026, through December 12, 2026, I rode 28.6 miles over 16 rides.");
		expect(cap.toWidget(dec, { view: "total" }).data.caption).toBe("so far, through Dec 12");
	});
});

describe("lifetime totals and the log's own", () => {
	const r = ridesOf(parseRides(GAPS), { month: "2025-06" })!;
	test("the model reads lifetime as the whole account and gets the riding since the log apart", () => {
		const m = cap.toModel(ridesOf(parseRides(GAPS))!);
		expect(m.lifetime).toMatchObject({ miles: r.miles, rides: 1135 });
		expect(m.lifetime.about).toContain("NOT the riding since logStart");
		expect(m.logStart).toBe("2025-11-22");
		expect(m.sinceLogStart).toMatchObject({ from: "2025-11-22", rides: 434 });
		expect(m.sinceLogStart.miles).toBe(794.2);
		expect(m.miles).toBeUndefined();
	});
	test("a month the log can't see: the model reads the since-log riding first, the lifetime only after it as context", () => {
		for (const [key, why] of [["2025-06", "before the log starts"], ["2026-03", "no record in the log"]] as const) {
			const m = cap.toModel(ridesOf(parseRides(GAPS), { month: key })!);
			// sinceLogStart leads (the card's figure), the lifetime comes last.
			expect(Object.keys(m)).toEqual(["sinceLogStart", "logStart", "asOf", "month", "note", "lifetime"]);
			expect(m.sinceLogStart).toMatchObject({ from: "2025-11-22", to: "2026-12-12", rides: 434 });
			expect(m.sinceLogStart.miles).toBe(794.2);
			expect(m.sinceLogStart.about).toContain("what the card shows");
			// No figure that reads as the month's: no miles, no week.
			expect(m.month).toEqual({ key, known: false, why });
			expect(m.week).toBeUndefined();
			expect(m.note).toContain("give the riding since logStart");
			expect(m.note).toContain("never give it instead of sinceLogStart");
			expect(m.lifetime).toMatchObject({ miles: r.miles, rides: 1135 });
			expect(m.lifetime.about).toMatch(/^Secondary context only/);
		}
	});
	test("a month before the log names the riding since it started, not the lifetime as since", () => {
		const text = ridesText(r, { month: "2025-06" });
		expect(text).toBe(
			"My ride log only starts on November 22, 2025, so I can't see June 2025. Since then I've ridden 794.2 miles over 434 rides. Counting my riding from before the log, my Bay Wheels lifetime total is 1,731.8 miles over 1,135 rides.",
		);
		// The live mistake: lifetime miles as the riding since Nov 22, 2025.
		expect(text).not.toContain("Since then I've ridden 1,731.8");
		expect(text).not.toMatch(/since (Nov(ember)? 22, 2025|then)[^.]*1,731\.8/i);
		const src = [...cap.facts(r).map(String), text];
		expect(ungrounded("Since November 22, 2025 I've ridden 794.2 miles over 434 rides.", src)).toEqual([]);
	});
	test("a month the log can't see gets a card of the riding since the log, as the text says", () => {
		const w = cap.toWidget(r, { view: "total" }) as unknown as { data: Record<string, unknown> };
		expect(w.data).toMatchObject({
			title: "bay wheels · since Nov 22, 2025",
			display: "794.2",
			unit: "mi",
			items: [{ label: "rides", value: "434" }],
			caption: "lifetime 1,731.8 mi over 1,135 rides",
		});
		// A month after the log starts with no record: the same card, and the text matches it.
		const mar = ridesOf(parseRides(GAPS), { month: "2026-03" })!;
		expect(mar.month!.known).toBe(false);
		expect(cap.toWidget(mar, { view: "total" }).data).toMatchObject({ title: "bay wheels · since Nov 22, 2025", display: "794.2" });
		expect(ridesText(mar, { month: "2026-03" })).toBe(
			"My ride log has no record for March 2026. It starts on November 22, 2025. Since then I've ridden 794.2 miles over 434 rides. Counting my riding from before the log, my Bay Wheels lifetime total is 1,731.8 miles over 1,135 rides.",
		);
		// The lifetime card is unchanged for "all".
		const all = ridesOf(parseRides(GAPS))!;
		expect(cap.toWidget(all, { view: "total" }).data).toMatchObject({ title: "bay wheels · lifetime" });
	});
	test("the description says which is which", () => {
		const d = REGISTRY.tools("2026-12-12").find((t) => t.name === "rides")!.description;
		expect(d).toContain("whole Bay Wheels account");
		expect(d).toContain("sinceLogStart");
	});
});

describe("weeks_ago: an earlier week, day by day", () => {
	const TODAY = "2026-12-12";
	const run = async (input: Record<string, unknown>) => {
		const call = REGISTRY.call("rides", input, TODAY)!;
		return REGISTRY.run(call, { load: testLoader({ today: TODAY, rides: parseRides(GAPS) }), today: TODAY });
	};
	test("a closed list in the tool's schema, 0 by default and hidden from the tool line", () => {
		const def = REGISTRY.tools(TODAY).find((t) => t.name === "rides")!;
		const p = (def.input_schema as { properties: Record<string, { enum?: unknown[] }> }).properties;
		expect(p.weeks_ago!.enum).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
		expect((def.input_schema as { required: string[] }).required).toContain("weeks_ago");
		expect(REGISTRY.call("rides", { weeks_ago: 13 }, TODAY)).toBeNull();
		expect(REGISTRY.call("rides", { weeks_ago: "1" }, TODAY)).toBeNull();
		expect(REGISTRY.args(REGISTRY.call("rides", { view: "by_day" }, TODAY)!, TODAY)).toEqual({ view: "by_day" });
		expect(REGISTRY.args(REGISTRY.call("rides", { view: "by_day", weeks_ago: 1 }, TODAY)!, TODAY)).toEqual({ view: "by_day", weeks_ago: 1 });
	});
	test("weeks_ago 1 is the 7 days before the last 7: card, sentence, model data and facts agree", async () => {
		const out = await run({ view: "by_day", weeks_ago: 1 });
		const r = out.result as ReturnType<typeof ridesOf> & {};
		expect(r.week.map((d) => d.date)).toEqual(["2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05"]);
		expect((out.widgets[0]!.data as { title: string }).title).toBe("bay wheels · Nov 29–Dec 5");
		expect(out.text).toStartWith("In the 7 days from Nov 29 to Dec 5 I rode ");
		const data = JSON.parse(out.content).data;
		expect(data.last7Days).toBeUndefined();
		expect(data.sevenDays).toMatchObject({ from: "2026-11-29", to: "2026-12-05", weeksAgo: 1 });
		expect(ungrounded(out.text, out.facts)).toEqual([]);
	});
	test("weeks_ago only moves the by_day view: the totals stay on the last 7 days", async () => {
		const out = await run({ view: "total", weeks_ago: 2 });
		expect((out.result as { weeksAgo: number }).weeksAgo).toBe(0);
	});
	test("a week before the log says so", async () => {
		const r = ridesOf(parseRides(CSV), { weeksAgo: 12 })!;
		expect(weekText(r)).toBe("My ride log only starts on November 22, 2025, so I can't see the 7 days from Sep 13 to Sep 19.");
	});
});

describe("view best: the days with the most miles", () => {
	const TODAY = "2026-12-12";
	// Sep 3–5 missed two nights (one span, the top entry), Sep 8–30 more
	// than a week (left out), then October.
	const SYN = `date,rides,distance,duration
2026-09-01,100,500.0,0
2026-09-02,102,503.0,0
2026-09-05,106,511.0,0
2026-09-06,107,516.0,0
2026-09-07,107,516.0,0
2026-10-01,120,560.0,0
2026-10-02,121,562.5,0
2026-10-03,123,566.5,0
`;
	const run = async (input: Record<string, unknown>, csv = SYN) => {
		const call = REGISTRY.call("rides", input, TODAY)!;
		const out = await REGISTRY.run(call, { load: testLoader({ today: TODAY, rides: parseRides(csv) }), today: TODAY });
		return { ...out, call, data: JSON.parse(out.content).data, list: out.widgets[0]!.data as { title: string; items: { label: string; value?: string; detail?: string }[]; caption?: string } };
	};
	test("in the schema, and its args stay short", () => {
		const def = REGISTRY.tools(TODAY).find((t) => t.name === "rides")!;
		expect((def.input_schema as { properties: Record<string, { enum?: unknown[] }> }).properties.view!.enum).toEqual(["total", "by_day", "best"]);
		expect(def.description).toContain('view "best" for the furthest, longest or biggest day');
		expect(REGISTRY.args(REGISTRY.call("rides", { view: "best" }, TODAY)!, TODAY)).toEqual({ view: "best" });
	});
	test("a span on top: flagged as its days, never one day's ride, with the best single day after it", async () => {
		const out = await run({ view: "best" });
		expect(out.text).toBe(
			"Since my log began on September 1, 2026, my biggest stretch was Sep 3–5 with 8.0 miles over 4 rides, but that covers 3 days my log counts together. My furthest single day was Sep 6 with 5.0 miles. My log keeps daily totals, not single rides.",
		);
		expect(out.data.bestDays.top[0]).toEqual({ date: "2026-09-05", from: "2026-09-03", days: 3, span: true, miles: 8, rides: 4 });
		expect(out.data.bestDays).toMatchObject({ scope: "since logStart", furthestSingleDay: { date: "2026-09-06", miles: 5, rides: 1 }, daysRidden: 5, unrankedLongGaps: 1 });
		expect(out.data.logStart).toBe("2026-09-01");
		expect(out.data.note).toContain('never "ride"');
		expect(out.data.note).toContain("never as one day's riding");
		expect(out.data.week).toBeUndefined();
		expect(out.list).toEqual({
			name: "bike",
			title: "bay wheels · best days since Sep 1, 2026",
			items: [
				{ label: "Sep 3–5", value: "8.0 mi", detail: "3 days, 4 rides" },
				{ label: "Sep 6", value: "5.0 mi", detail: "1 ride" },
				{ label: "Oct 3", value: "4.0 mi", detail: "2 rides" },
				{ label: "Sep 2", value: "3.0 mi", detail: "2 rides" },
				{ label: "Oct 2", value: "2.5 mi", detail: "1 ride" },
			],
			caption: "furthest single day Sep 6: 5.0 mi; 1 longer gap in my log not ranked; daily totals, not single rides",
		});
		expect(ungrounded(out.text, out.facts)).toEqual([]);
		expect(ungrounded("My best was Sep 3 to 5, 8 miles over 3 days, and Oct 3 came to 4 miles over 2 rides; 5 days ridden.", out.facts)).toEqual([]);
	});
	test("a month: its days only", async () => {
		const out = await run({ view: "best", month: "2026-10" });
		expect(out.text).toBe("In October 2026, my furthest day was Oct 3 with 4.0 miles over 2 rides. My log keeps daily totals, not single rides.");
		expect(out.list.title).toBe("bay wheels · best days in October 2026");
		expect(out.list.items.map((i) => i.label)).toEqual(["Oct 3", "Oct 2"]);
		expect(out.data.bestDays.scope).toBe("2026-10");
		expect(ungrounded(out.text, out.facts)).toEqual([]);
	});
	test("a month with no data, after the log starts or before it", async () => {
		const nov = await run({ view: "best", month: "2026-11" });
		expect(nov.text).toBe("My ride log has no record for November 2026, so I can't pick a best day there.");
		expect(nov.data).toMatchObject({ month: { key: "2026-11", known: false, why: "no record in the log" } });
		expect(nov.data.bestDays).toBeUndefined();
		expect(nov.list).toMatchObject({ items: [], caption: "no record in my log" });
		const jun = await run({ view: "best", month: "2026-06" });
		expect(jun.text).toBe("My ride log only starts on September 1, 2026, so I can't see June 2026.");
		expect(jun.list.caption).toBe("my log starts Sep 1, 2026");
	});
	test("on the repo's log: the top 5, the span flagged, grounded", async () => {
		const out = await run({ view: "best" }, readFileSync(DEFAULT_CSV, "utf8"));
		const top = out.data.bestDays.top as { date: string; from?: string; days?: number; miles: number }[];
		expect(top).toHaveLength(5);
		expect(top.map((d) => d.miles)).toEqual([...top.map((d) => d.miles)].sort((a, b) => b - a));
		for (const d of top) expect(d.days ?? 1).toBeLessThanOrEqual(7);
		expect(out.list.title).toBe("bay wheels · best days since Nov 22, 2025");
		expect(out.list.items).toHaveLength(5);
		for (const [i, d] of top.entries()) expect(out.list.items[i]!.detail!.includes(" days")).toBe(!!d.from);
		expect(out.text).toStartWith("Since my log began on November 22, 2025, my ");
		expect(ungrounded(out.text, out.facts)).toEqual([]);
	});
	test("follow-ups: a month's total and the month before's best; after the best ever, last month's best", async () => {
		const labels = async (input: Record<string, unknown>) => {
			const out = await run(input, GAPS);
			return REGISTRY.followups([{ call: out.call, result: out.result }], TODAY).map((f) => f.label);
		};
		expect(await labels({ view: "best", month: "2026-10" })).toEqual([
			"how much did you ride in October 2026?",
			"what was your best day in September 2026?",
			"what was your best day ever?",
		]);
		expect(await labels({ view: "best" })).toEqual(["what was your best day in November 2026?", "how much did you ride this week?", "how far have you biked?"]);
		// A month the log can't see offers no total for it.
		expect(await labels({ view: "best", month: "2025-06" })).toEqual(["what was your best day ever?"]);
	});
	test("its template questions are free", () => {
		expect(REGISTRY.isSuggestion("what was your best day ever?", TODAY)).toBe(true);
		expect(REGISTRY.isSuggestion("what was your best day in October 2026?", TODAY)).toBe(true);
		expect(REGISTRY.isSuggestion("when did you ride the furthest?", TODAY)).toBe(false);
	});
});

describe("on the test loader: answered, empty, unreachable, refused", () => {
	const TODAY = "2026-12-12";
	const run = (input: Record<string, unknown>, load = testLoader({ today: TODAY, rides: parseRides(CSV) })) =>
		REGISTRY.run(REGISTRY.call("rides", input, TODAY)!, { load, today: TODAY });
	test("answered: the lifetime card, sentence and facts agree", async () => {
		const out = await run({});
		expect(out.ok).toBe(true);
		expect(out.widgets[0]).toMatchObject({ kind: "stat", data: { name: "bike", title: "bay wheels · lifetime", value: 1731.8, display: "1,731.8" } });
		expect(out.text).toStartWith("I've ridden 1,731.8 miles on Bay Wheels bikes over 1,135 rides.");
		expect(ungrounded(out.text, out.facts)).toEqual([]);
	});
	test("empty: a log with no rows is none, said plainly, with no card", async () => {
		const out = await run({}, testLoader({ today: TODAY, empty: ["bike.totals"] }));
		expect(out.ok).toBe(true);
		expect(out.text).toBe("My ride log is empty right now, so I can't tell you about my riding.");
		expect(out.widgets).toEqual([]);
		expect(out.facts).toEqual([]);
		expect(JSON.parse(out.content).data).toEqual({ note: "No card: the ride log has no rows. Say so; never give a figure." });
	});
	test("unreachable: the load threw, so the result is null and no card", async () => {
		const out = await run({}, memoryLoader(() => ""));
		expect(out.ok).toBe(false);
		expect(out.result).toBeNull();
		expect(out.text).toBe("I can't reach my ride log right now.");
		expect(out.widgets).toEqual([]);
		expect(out.facts).toEqual([]);
	});
	test("refused: an input outside the tool's schema never runs", () => {
		expect(REGISTRY.call("rides", { month: "2024-10" }, TODAY)).toBeNull();
		expect(REGISTRY.call("rides", { month: "2027-01" }, TODAY)).toBeNull();
		expect(REGISTRY.call("rides", { view: "chart" }, TODAY)).toBeNull();
		expect(REGISTRY.call("rides", { weeks_ago: 13 }, TODAY)).toBeNull();
		expect(REGISTRY.call("rides", { miles: 10 }, TODAY)).toBeNull();
	});
});

describe("weekSpans and weekTotals", () => {
	const rows = parseRides(`date,rides,distance,duration
2025-11-22,701,937.6,396842
2025-12-31,740,990.0,410000
2026-01-05,745,1000.0,412000
2026-01-06,746,1002.5,412600
2026-01-08,748,1010.0,414000
`);
	const week = ridesOf(rows)!.week;
	test("spans fold a day with no snapshot into the day that covers it", () => {
		expect(weekSpans(week).map((d) => [d.from ?? "", d.date])).toEqual([
			["2026-01-01", "2026-01-05"],
			["", "2026-01-06"],
			["2026-01-07", "2026-01-08"],
		]);
	});
	test("the week's totals (the log's change over it) and its best entry", () => {
		expect(weekTotals(week)).toEqual({
			miles: 20,
			rides: 8,
			days: 3,
			off: 0,
			noRecord: ["2026-01-02", "2026-01-03", "2026-01-04", "2026-01-07"],
			best: { date: "2026-01-05", miles: 10, rides: 5, known: true, from: "2026-01-01" },
		});
		expect(weekTotals([{ date: "2026-01-01", miles: 0, rides: 0, known: true }])).toEqual({ miles: 0, rides: 0, days: 0, off: 1, noRecord: [], best: undefined });
	});
	test("a gap the totals didn't move across is days off; before the log is unknown, and nothing covers it", () => {
		const w = ridesOf(parseRides("date,rides,distance,duration\n2026-01-01,1,10,0\n2026-01-04,1,10,0\n2026-01-05,2,12,0\n"))!.week;
		expect(weekSpans(w)).toHaveLength(7);
		expect(weekTotals(w)).toMatchObject({ off: 4, noRecord: ["2025-12-30", "2025-12-31"], days: 1 });
	});
	test("an empty log is no result", () => expect(ridesOf([])).toBeNull());
});
