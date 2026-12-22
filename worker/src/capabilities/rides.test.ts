import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { REGISTRY } from ".";
import { ungrounded } from "../ai/grounding";
import { parseRides, type LogDay } from "@whois/domain/bike-rules";
import { addDays, daysBetween } from "@whois/domain/time";
import { offerBook } from "../core/offers";
import { checkEvent } from "@whois/chat-protocol/events";
import { memoryLoader, type Load, type RpcInput, type Source } from "../core/source";
import { ridesOf, testLoader } from "../../test-support/data-stub";
import { frameOf, partOf, rowsOf } from "../../test-support/cards";
import type { Widget } from "@whois/chat-protocol/cards";
import { bikeRides, ridesText, weekSpans, weekText, weekTotals } from "./rides";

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
/** Rides' miles, as stats asks them. */
const MILES = { verb: "stats", metric: "miles", by: "total" } as const;
const DEFAULT_CSV = new URL("../../../src/data/bike-stats.csv", import.meta.url);
const r = ridesOf(parseRides(CSV))!;
const cap = bikeRides as unknown as {
	toWidget: (r: unknown, input: Record<string, unknown>) => Widget;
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
const sources = (input: object = {}) => [...cap.facts(r).map(String), ridesText(r, input)];

describe("a night the log missed", () => {
	test("the list folds it into the next day as a range, never a day off", () => {
		const w = cap.toWidget(r, { verb: "stats", metric: "miles", by: "day" });
		expect(rowsOf(w)).toEqual([
			{ title: "Dec 6", value: "·" },
			{ title: "Dec 7–8", value: "4.1 mi", detail: "2 days" },
			{ title: "Dec 9", value: "2.3 mi" },
			{ title: "Dec 10", value: "4.7 mi" },
			{ title: "Dec 11", value: "4.1 mi" },
			{ title: "Dec 12", value: "4.2 mi" },
		]);
		// The week is still the log's change over it.
		expect(frameOf(w).caption).toBe("19.4 mi in all");
	});
	test("the sentence says which day has no record", () => {
		expect(weekText(r)).toBe(
			"In the last 7 days I rode 19.4 miles over 10 rides, the most on Dec 10 with 4.7 miles. My log has no record for Dec 7, so Dec 7–8 is counted together.",
		);
	});
	test("a range grounds", () => {
		expect(ungrounded("I rode 4.1 miles over Dec 7–8 and 19.4 in the last 7 days.", sources({ verb: "stats", metric: "miles", by: "day" }))).toEqual([]);
		expect(ungrounded("Dec 7 and 8 together came to 4.1 miles over 2 days.", sources())).toEqual([]);
	});
	test("the model is told the gap is unknown, not a day off", () => {
		const m = cap.toModel(r);
		expect(m.week[1]).toEqual({ date: "2026-12-08", from: "2026-12-07", miles: expect.any(Number), rides: 2 });
		expect(m.week.map((d: { date: string }) => d.date)).not.toContain("2026-12-07");
		expect(m.last7Days).toMatchObject({ rides: 10, daysOff: 1, noRecord: ["2026-12-07"] });
		expect(m.note).toContain("unknown, not days off");
	});
	test("no gap, no note", () => {
		const full = ridesOf(parseRides(CSV.replace("2026-12-08,", "2026-12-07,1126,1714.0,618000\n2026-12-08,")))!;
		expect(full.week.every((d) => d.known && !d.from)).toBe(true);
		expect(cap.toModel(full).note).toBeUndefined();
		expect(weekText(full)).not.toContain("no record");
	});
});

describe("the period or month a question can name", () => {
	const TODAY = "2026-12-12";
	const run = (input: Record<string, unknown>) => REGISTRY.run(REGISTRY.call("rides", input, TODAY)!, { load: testLoader({ today: TODAY, rides: parseRides(CSV) }), today: TODAY });
	test("a month by name parses whatever it is; the schema doesn't change with the date", () => {
		expect(REGISTRY.call("rides", { ...MILES, month: "2025-06" }, TODAY)).toEqual({ name: "rides", input: { ...MILES, period: null, month: "2025-06", year: null } });
		expect(REGISTRY.call("rides", { ...MILES, month: "2024-10" }, TODAY)).not.toBeNull();
		for (const bad of ["2026-13", "october", "2026-10-01"]) expect(REGISTRY.call("rides", { ...MILES, month: bad }, TODAY), bad).toBeNull();
		const schema = (today: string) => JSON.stringify(REGISTRY.tools(today).find((t) => t.name === "stats")!.input_schema);
		expect(schema("2026-12-31")).toBe(schema("2027-01-01"));
		expect(schema(TODAY)).not.toContain("pattern");
	});
	test("a month before the log reaches the tool and gets an honest answer", () => {
		const june = ridesOf(parseRides(CSV), { month: "2025-06" });
		expect(ridesText(june, { month: "2025-06" })).toStartWith("My ride log only starts on November 22, 2025, so I can't see June 2025.");
	});
	test("this and last month are the month's figure; a month to come or another period doesn't parse", async () => {
		const monthOf = async (period: string) => (await run({ ...MILES, period })).result as { month: { month: string } };
		expect((await monthOf("last_month")).month.month).toBe("2026-11");
		expect((await monthOf("this_month")).month.month).toBe("2026-12");
		expect(REGISTRY.call("rides", { ...MILES, month: "2027-01" }, TODAY)).toBeNull();
		for (const period of ["this_year", "last_week"]) expect(REGISTRY.call("rides", { ...MILES, period }, TODAY)).toBeNull();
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
		const w = cap.toWidget(oct, { verb: "stats", metric: "miles", by: "total" });
		expect(partOf(w, "figure").note).toBe("covers Sep 15 – Oct 31: gaps in my log");
	});
	test("November stops at its last snapshot, Nov 29", () => {
		expect(ridesText(nov, { month: "2026-11" })).toBe(
			"I can't count November 2026 exactly: my log has a gap across its end. From November 1 to November 29, 2026 I rode 54.6 miles over 29 rides.",
		);
		expect(partOf(cap.toWidget(nov, { verb: "stats", metric: "miles", by: "total" }), "figure").note).toBe("covers Nov 1 – Nov 29: gaps in my log");
	});
	test("the model gets the span and is told not to compare months as exact", () => {
		const m = cap.toModel(oct);
		expect(m.month.covers).toEqual({ from: "2026-09-15", to: "2026-10-31" });
		expect(m.note).toContain("NOT exactly October 2026");
		expect(m.note).toContain("nor exact against another month");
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
		expect(partOf(cap.toWidget(full, { verb: "stats", metric: "miles", by: "total" }), "figure").note).toBeUndefined();
		expect(cap.toModel(full).month.covers).toEqual({ from: "2026-11-01", to: "2026-11-30" });
	});
	test("this month, still running, says so", () => {
		const dec = ridesOf(parseRides(GAPS.replace("2026-11-29,", "2026-11-30,")), { month: "2026-12" })!;
		expect(ridesText(dec, { month: "2026-12" })).toBe("So far in December 2026, through December 12, 2026, I rode 28.6 miles over 16 rides.");
		expect(partOf(cap.toWidget(dec, { verb: "stats", metric: "miles", by: "total" }), "figure").note).toBe("so far, through Dec 12");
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
			expect(m.note).toContain("never the month's figure");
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
		const w = cap.toWidget(r, { verb: "stats", metric: "miles", by: "total" });
		expect(frameOf(w).title).toBe("bay wheels · since Nov 22, 2025");
		expect(partOf(w, "figure")).toMatchObject({
			display: "794.2",
			unit: "mi",
			stats: [{ label: "rides", value: "434" }],
			note: "lifetime 1,731.8 mi over 1,135 rides",
		});
		// A month after the log starts with no record: the same card, and the text matches it.
		const mar = ridesOf(parseRides(GAPS), { month: "2026-03" })!;
		expect(mar.month!.known).toBe(false);
		expect(frameOf(cap.toWidget(mar, { verb: "stats", metric: "miles", by: "total" }))).toMatchObject({ title: "bay wheels · since Nov 22, 2025", parts: [{ display: "794.2" }] });
		expect(ridesText(mar, { month: "2026-03" })).toBe(
			"My ride log has no record for March 2026. It starts on November 22, 2025. Since then I've ridden 794.2 miles over 434 rides. Counting my riding from before the log, my Bay Wheels lifetime total is 1,731.8 miles over 1,135 rides.",
		);
		// The lifetime card is unchanged for "all".
		const all = ridesOf(parseRides(GAPS))!;
		expect(cap.toWidget(all, { verb: "stats", metric: "miles", by: "total" }).data).toMatchObject({ title: "bay wheels · lifetime" });
	});
	test("the verb's line says which is which (the note above, the rest)", () => {
		const d = REGISTRY.tools("2026-12-12").find((t) => t.name === "stats")!.description;
		expect(d).toMatch(/\nrides: .*his whole account, lifetime/);
	});
});

describe("by day: the log's last 7 days, never an earlier week", () => {
	test("weeks_ago is gone", () => {
		expect(REGISTRY.call("rides", { verb: "stats", metric: "miles", by: "day", weeks_ago: 1 }, "2026-12-12")).toBeNull();
		expect(REGISTRY.args(REGISTRY.call("rides", { verb: "stats", metric: "miles", by: "day" }, "2026-12-12")!, "2026-12-12")).toEqual({ verb: "stats", metric: "miles", by: "day" });
	});
	test("last week isn't a period it takes, and a month is refused, never answered with the last 7 days", () => {
		const byDay = { source: "rides", metric: "miles", by: "day" };
		expect(REGISTRY.use("stats", { ...byDay, period: "last_week" }, "2026-12-12")).toEqual({ error: 'period: rides answers "all_time", "this_month", "last_month", none, not "last_week"' });
		expect(REGISTRY.use("stats", { ...byDay, period: "this_month" }, "2026-12-12")).toEqual({ error: "by: day is the log's last 7 days, not this_month: ask it with no period" });
	});
});

describe("list top: the days with the most miles", () => {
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
		return { ...out, call, data: JSON.parse(out.content).data, list: { ...frameOf(out.widgets[0]!), items: rowsOf(out.widgets[0]!) } };
	};
	test("list(rides) top, and its args stay short", () => {
		const def = REGISTRY.tools(TODAY).find((t) => t.name === "list")!;
		expect(def.description).toMatch(/\nrides: top: his best days, the most miles in a day \(the furthest, longest or biggest\).+; sort top; period .+; month \(/);
		expect(REGISTRY.use("list", { source: "rides", sort: "top" }, TODAY)).toEqual({ call: { name: "rides", input: { verb: "list", sort: "top", period: "all_time", limit: null, month: null, year: null } } });
		expect(REGISTRY.args(REGISTRY.call("rides", { verb: "list", sort: "top" }, TODAY)!, TODAY)).toEqual({ verb: "list", sort: "top" });
	});
	test("a span on top: flagged as its days, never one day's ride, with the best single day after it", async () => {
		const out = await run({ verb: "list", sort: "top" });
		expect(out.text).toBe(
			"Since my log began on September 1, 2026, my biggest stretch was Sep 3–5 with 8.0 miles over 4 rides, but that covers 3 days my log counts together. My furthest single day was Sep 6 with 5.0 miles. My log keeps daily totals, not single rides.",
		);
		expect(out.data.bestDays.top[0]).toEqual({ date: "2026-09-05", from: "2026-09-03", days: 3, span: true, miles: 8, rides: 4 });
		expect(out.data.bestDays).toMatchObject({ scope: "since logStart", furthestSingleDay: { date: "2026-09-06", miles: 5, rides: 1 }, daysRidden: 5, unrankedLongGaps: 1 });
		expect(out.data.logStart).toBe("2026-09-01");
		expect(out.data.note).toContain("a day, not a ride");
		expect(out.data.note).toContain("not one day's riding");
		expect(out.data.week).toBeUndefined();
		expect(out.widgets[0]!.data).toEqual({
			name: "bike",
			title: "bay wheels · best days since Sep 1, 2026",
			parts: [
				{
					type: "rows",
					source: "rides",
					rows: [
						{ title: "Sep 3–5", value: "8.0 mi", detail: "3 days, 4 rides" },
						{ title: "Sep 6", value: "5.0 mi", detail: "1 ride" },
						{ title: "Oct 3", value: "4.0 mi", detail: "2 rides" },
						{ title: "Sep 2", value: "3.0 mi", detail: "2 rides" },
						{ title: "Oct 2", value: "2.5 mi", detail: "1 ride" },
					],
				},
			],
			caption: "furthest single day Sep 6: 5.0 mi; 1 longer gap in my log not ranked; daily totals, not single rides",
		});
		expect(ungrounded(out.text, out.facts)).toEqual([]);
		expect(ungrounded("My best was Sep 3 to 5, 8 miles over 3 days, and Oct 3 came to 4 miles over 2 rides; 5 days ridden.", out.facts)).toEqual([]);
	});
	test("a month: its days only", async () => {
		const out = await run({ verb: "list", sort: "top", month: "2026-10" });
		expect(out.text).toBe("In October 2026, my furthest day was Oct 3 with 4.0 miles over 2 rides. My log keeps daily totals, not single rides.");
		expect(out.list.title).toBe("bay wheels · best days in October 2026");
		expect(out.list.items.map((i) => i.title)).toEqual(["Oct 3", "Oct 2"]);
		expect(out.data.bestDays.scope).toBe("2026-10");
		expect(ungrounded(out.text, out.facts)).toEqual([]);
	});
	test("a month with no data, after the log starts or before it", async () => {
		const nov = await run({ verb: "list", sort: "top", month: "2026-11" });
		expect(nov.text).toBe("My ride log has no record for November 2026, so I can't pick a best day there.");
		expect(nov.data).toMatchObject({ month: { key: "2026-11", known: false, why: "no record in the log" } });
		expect(nov.data.bestDays).toBeUndefined();
		expect(nov.list).toMatchObject({ items: [], caption: "no record in my log" });
		const jun = await run({ verb: "list", sort: "top", month: "2026-06" });
		expect(jun.text).toBe("My ride log only starts on September 1, 2026, so I can't see June 2026.");
		expect(jun.list.caption).toBe("my log starts Sep 1, 2026");
	});
	test("on the repo's log: the top 5, the span flagged, grounded", async () => {
		const out = await run({ verb: "list", sort: "top" }, readFileSync(DEFAULT_CSV, "utf8"));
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
		expect(await labels({ verb: "list", sort: "top", month: "2026-10" })).toEqual([
			"how much did you ride in October 2026?",
			"what was your best day in September 2026?",
		]);
		expect(await labels({ verb: "list", sort: "top" })).toEqual(["what was your best day in November 2026?", "how much did you ride this week?"]);
		// A month the log can't see offers no total for it.
		expect(await labels({ verb: "list", sort: "top", month: "2025-06" })).toEqual(["what was your best day ever?"]);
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
		const out = await run(MILES);
		expect(out.ok).toBe(true);
		expect(out.widgets[0]).toMatchObject({ kind: "card", data: { name: "bike", title: "bay wheels · lifetime", parts: [{ type: "figure", source: "rides", value: 1731.8, display: "1,731.8" }] } });
		expect(out.text).toStartWith("I've ridden 1,731.8 miles on Bay Wheels bikes over 1,135 rides.");
		expect(ungrounded(out.text, out.facts)).toEqual([]);
	});
	test("empty: a log with no rows is none, said plainly, with no card", async () => {
		const out = await run(MILES, testLoader({ today: TODAY, empty: ["bike.totals"] }));
		expect(out.ok).toBe(true);
		expect(out.text).toBe("My ride log is empty right now, so I can't tell you about my riding.");
		expect(out.widgets).toEqual([]);
		expect(out.facts).toEqual([]);
		expect(JSON.parse(out.content).data).toEqual({ note: "No card: the ride log has no rows." });
	});
	test("unreachable: the load threw, so the result is null and no card", async () => {
		const out = await run(MILES, memoryLoader(() => ""));
		expect(out.ok).toBe(false);
		expect(out.result).toBeNull();
		expect(out.text).toBe("I can't reach my ride log right now.");
		expect(out.widgets).toEqual([]);
		expect(out.facts).toEqual([]);
	});
	test("refused: an input outside the tool's schema never runs", () => {
		expect(REGISTRY.call("rides", { ...MILES, month: "2026-13" }, TODAY)).toBeNull();
		expect(REGISTRY.call("rides", { ...MILES, month: "2027-01" }, TODAY)).toBeNull();
		expect(REGISTRY.call("rides", { ...MILES, period: "yesterday" }, TODAY)).toBeNull();
		expect(REGISTRY.call("rides", { ...MILES, by: "chart" }, TODAY)).toBeNull();
		expect(REGISTRY.call("rides", { ...MILES, year: 2026 }, TODAY)).toBeNull();
		expect(REGISTRY.call("rides", { ...MILES, weeks_ago: 0 }, TODAY)).toBeNull();
		expect(REGISTRY.call("rides", { view: "total" }, TODAY)).toBeNull();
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

describe("the offers (CHAT_SHOW on): miles by month, days ridden this month", () => {
	/** A ride log a row a day from `from` through `to`, a 2-mile ride on each
	 *  day `rode` (but the first), no row on the days in `skip` (a missed
	 *  night: its riding goes on the next row). */
	function logOf(from: string, to: string, rode: (d: string) => boolean = () => true, skip: string[] = []): LogDay[] {
		const rows: LogDay[] = [];
		let rides = 0;
		for (let d = from; d <= to; d = addDays(d, 1)) {
			if (d > from && rode(d)) rides++;
			if (!skip.includes(d)) rows.push({ date: d, rides, miles: rides * 2, seconds: rides * 600 });
		}
		return rows;
	}
	const range = (from: string, to: string) => Array.from({ length: daysBetween(from, to) + 1 }, (_, i) => addDays(from, i));
	const LIFETIME = { verb: "stats", metric: "miles", by: "total" };
	const BY_DAY = { verb: "stats", metric: "miles", by: "day" };
	/** The call with offering on (or off), on a log; `swap` answers some
	 *  loads otherwise (by "tool{input}"): a failure, an older log's. */
	async function offers(input: Record<string, unknown>, rows: LogDay[], today: string, offering = true, swap: Record<string, Load> = {}) {
		const calls: { source: string; tool: string; input: Record<string, unknown> }[] = [];
		const base = testLoader({ today, rides: rows, calls });
		const load = (<T>(s: Source<T>, i?: RpcInput) => (swap[`${s.name.split(".")[1]}${JSON.stringify(i ?? {})}`] ?? base)(s, i)) as Load;
		const out = await REGISTRY.run(REGISTRY.call("rides", input, today)!, { load, today, ...(offering ? { offering } : {}) });
		const o = REGISTRY.offered({ ...out, line: "c1" });
		// Every offer is a widget the page reads.
		for (const { widget: w } of o.others) checkEvent({ type: "widget", id: "w1", kind: w.kind, v: w.v, status: "ready", data: w.data, text: w.text });
		const other = (key: string) => o.others.find((x) => x.key === key)?.widget;
		return { out, o, keys: o.others.map((x) => x.key), calls: calls.map((c) => `${c.tool}${JSON.stringify(c.input)}`), months: other("months"), days: other("days") };
	}

	describe("miles by month", () => {
		// Daily rides from Nov 22, 2025; no row at all in March 2026.
		const rows = logOf("2025-11-22", "2026-12-12", () => true, range("2026-03-01", "2026-03-31"));
		test("a line of the last 12 months, named bike, source rides; its ends said", async () => {
			const { months } = await offers(LIFETIME, rows, "2026-12-12");
			// A whole year: no caption at all (the year's figure names its days), and the card still fits card@1.
			const whole = (await offers(LIFETIME, logOf("2025-11-22", "2026-12-12"), "2026-12-12")).months!;
			expect(frameOf(whole).caption).toBeUndefined();
			// Every month there: a bar each, the month so far marked.
			expect(partOf(whole, "chart").mode).toBe("bars");
			expect(frameOf(months!)).toMatchObject({ name: "bike", title: "bay wheels · miles by month" });
			const chart = partOf(months!, "chart");
			expect(chart).toMatchObject({ source: "rides", series: [{ label: "miles a month" }], ends: ["Jan 2026 · 62.0 mi", "Dec 1–12 · 24.0 mi"] });
			expect([chart.series[0]!.points[0], chart.series[0]!.points.at(-1)]).toEqual([
				{ x: "2026-01-01", y: 62 },
				{ x: "2026-12-01", y: 24, mark: "today" },
			]);
		});
		test("over it, this year's miles and rides so far: not exact when a month of it has no record", async () => {
			const { months } = await offers(LIFETIME, rows, "2026-12-12");
			const points = partOf(months!, "chart").series[0]!.points;
			const miles = Math.round(points.reduce((n, p) => n + p.y, 0) * 10) / 10;
			expect(partOf(months!, "figure")).toMatchObject({ source: "rides", value: miles, unit: "mi", metric: "in 2026", exact: false, window: { from: "2026-01-01", to: "2026-12-12" } });
			expect(months!.text).toContain(`${miles.toLocaleString("en-US", { minimumFractionDigits: 1 })} mi (in 2026) (Jan 1 – Dec 12, not exact)`);
			// Every month of it, whole: exact, and the log's own change over the year.
			const whole = logOf("2025-11-22", "2026-12-12");
			const year = partOf((await offers(LIFETIME, whole, "2026-12-12")).months!, "figure");
			const [dec31, latest] = [whole.find((d) => d.date === "2025-12-31")!, whole.at(-1)!];
			expect(year).toMatchObject({ value: latest.miles - dec31.miles, exact: true, stats: [{ label: "rides", value: String(latest.rides - dec31.rides) }] });
			expect(ungrounded(`I've ridden ${year.display} miles in 2026.`, [(await offers(LIFETIME, whole, "2026-12-12")).months!.text])).toEqual([]);
		});
		test("the offer's label carries the year's figure, and says when it isn't exact", async () => {
			const label = async (log: LogDay[]) => (await offers(LIFETIME, log, "2026-12-12")).o.others.find((x) => x.key === "months")!.label;
			expect(await label(rows)).toMatch(/^[\d,]+\.\d mi this year \(not exact\), by month$/);
			const whole = logOf("2025-11-22", "2026-12-12");
			expect(await label(whole)).toBe(`${(whole.at(-1)!.miles - whole.find((d) => d.date === "2025-12-31")!.miles).toFixed(1)} mi this year, by month`);
		});
		test("a month with no record is no point, never a 0, and is named; the month after it isn't exact", async () => {
			const { months } = await offers(LIFETIME, rows, "2026-12-12");
			const points = partOf(months!, "chart").series[0]!.points;
			expect(points.map((p) => p.x.slice(0, 7))).toEqual(["2026-01", "2026-02", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"]);
			expect(points.every((p) => p.y > 0)).toBe(true);
			// April's figure takes in March's riding, across the gap.
			expect(points[2]).toEqual({ x: "2026-04-01", y: 122, mark: "off" });
			// Bars would close up over March: a line runs past it instead.
			expect(partOf(months!, "chart").mode).toBeUndefined();
			expect(frameOf(months!).caption).toEqual(["no record for Mar 2026", "Apr 2026 not exact: gaps in my log"]);
		});
		test("it starts where the log does, across the year's end", async () => {
			const { months } = await offers(LIFETIME, logOf("2025-11-22", "2026-02-10"), "2026-02-10");
			expect(partOf(months!, "chart").series[0]!.points.map((p) => p.x)).toEqual(["2025-11-01", "2025-12-01", "2026-01-01", "2026-02-01"]);
			expect(partOf(months!, "chart").ends).toEqual(["Nov 22–30 · 16.0 mi", "Feb 1–10 · 20.0 mi"]);
			expect(frameOf(months!).caption).toEqual(["Nov 22, 2025 – Feb 10, 2026"]);
		});
		test("not from a month whose figure reaches back over months the log can't see", async () => {
			const { months } = await offers(LIFETIME, parseRides(GAPS), "2026-12-12");
			// September's covers Nov 23, 2025 – Sep 14: the line starts in October.
			expect(partOf(months!, "chart").series[0]!.points.map((p) => p.x)).toEqual(["2026-10-01", "2026-11-01", "2026-12-01"]);
			expect(frameOf(months!).caption).toEqual(["Oct 2026, Nov 2026 and Dec 2026 not exact: gaps in my log"]);
		});
		test("not from a month whose figure takes in the whole month before it", async () => {
			// No row in January, the 12 months' first: February's figure covers Jan 1 – Feb 28.
			const { months } = await offers(LIFETIME, logOf("2025-11-01", "2026-12-10", () => true, range("2026-01-01", "2026-01-31")), "2026-12-10");
			expect(partOf(months!, "chart").series[0]!.points[0]!.x).toBe("2026-03-01");
		});
		test("under two months, no chart and no offer", async () => {
			const { months, keys } = await offers(LIFETIME, logOf("2026-12-01", "2026-12-12"), "2026-12-12");
			expect(months).toBeUndefined();
			expect(keys).toEqual(["week"]);
		});
	});

	describe("days ridden this month", () => {
		// Mon, Wed and Fri; no snapshot on Monday Dec 7, so Dec 8's row has its ride.
		const mwf = (d: string) => [1, 3, 5].includes(new Date(`${d}T00:00:00Z`).getUTCDay());
		const rows = logOf("2026-11-01", "2026-12-12", mwf, ["2026-12-07"]);
		const glyphs = (w: Widget) => partOf(w, "grid").rows.map((r) => `${r.label}: ${r.cells.map((c) => c.mark ?? c.state).join(" ")}`);
		test("a calendar of the month, a week a row; ridden, not, today and to come; named bike, source rides", async () => {
			const { days, calls } = await offers(BY_DAY, rows, "2026-12-12");
			expect(frameOf(days!)).toMatchObject({ name: "bike", title: "bay wheels · days ridden, December 2026" });
			const grid = partOf(days!, "grid");
			expect(grid.source).toBe("rides");
			expect(grid.legend).toEqual([
				{ state: "on", label: "rode" },
				{ state: "miss", label: "no ride" },
			]);
			expect(glyphs(days!)).toEqual([
				"Nov 30: off miss on miss on miss miss",
				"Dec 7: ? on on miss on today future",
				"Dec 14: future future future future future future future",
				"Dec 21: future future future future future future future",
				"Dec 28: future future future future future future future",
			]);
			// The week before the last 7 is one more load.
			expect(calls.filter((c) => c.startsWith("week"))).toEqual(['week{"ago":0}', 'week{"ago":1}']);
		});
		test("a night the log missed is ?, the day after it ridden, both named; the stats count it once", async () => {
			const { days } = await offers(BY_DAY, rows, "2026-12-12");
			expect(partOf(days!, "figure").stats).toEqual([
				{ label: "days ridden", value: "5 of 10" },
				{ label: "no record", value: "1 day" },
			]);
			expect(frameOf(days!).caption).toEqual(["Dec 1 – Dec 12", "no record for Dec 7: Dec 7–8 counted together"]);
			expect(days!.text).toContain("days ridden: 5 of 10, no record: 1 day");
		});
		test("the month's first day: nothing until the log has it, then the one day", async () => {
			const none = await offers(BY_DAY, logOf("2026-11-01", "2026-11-30"), "2026-12-01");
			expect(none.days).toBeUndefined();
			expect(none.calls.filter((c) => c.startsWith("week"))).toEqual(['week{"ago":0}']);
			const { days } = await offers(BY_DAY, logOf("2026-11-01", "2026-12-01"), "2026-12-01");
			expect(glyphs(days!)[0]).toBe("Nov 30: off on future future future future future");
			expect(partOf(days!, "figure").stats).toEqual([{ label: "days ridden", value: "1 of 1" }]);
			expect(frameOf(days!).caption).toEqual(["Dec 1"]);
		});
		test("days before the log starts are nothing, not a missed night", async () => {
			const { days } = await offers(BY_DAY, logOf("2026-12-03", "2026-12-05", (d) => d !== "2026-12-05"), "2026-12-05");
			expect(glyphs(days!)[0]).toBe("Nov 30: off off off miss on today future");
			expect(partOf(days!, "figure").stats).toEqual([{ label: "days ridden", value: "1 of 2" }]);
		});
		test("a load only an offer needs fails: the answer stands, without that offer", async () => {
			const fail: Load = () => Promise.reject(new Error("down"));
			const week = await offers(BY_DAY, rows, "2026-12-12", true, { 'week{"ago":1}': fail, 'months{"months":36}': fail });
			expect(week.out.ok).toBe(true);
			expect(week.keys).toEqual(["total"]);
			const life = await offers(LIFETIME, rows, "2026-12-12", true, { 'months{"months":36}': fail });
			expect(life.out.ok).toBe(true);
			expect(life.keys).toEqual(["week"]);
		});
		test("weeks read against different latest days (a cache across the nightly write): no calendar", async () => {
			const older = testLoader({ today: "2026-12-11", rides: rows.filter((d) => d.date < "2026-12-12") });
			const { days, keys } = await offers(BY_DAY, rows, "2026-12-12", true, { 'week{"ago":1}': older });
			expect(days).toBeUndefined();
			expect(keys).toEqual(["months", "total"]);
		});
		test("across the year's end: January's first row starts in December, a gap over the 1st named", async () => {
			const { days } = await offers(BY_DAY, logOf("2026-12-01", "2027-01-03", () => true, ["2026-12-31", "2027-01-01"]), "2027-01-03");
			expect(frameOf(days!).title).toBe("bay wheels · days ridden, January 2027");
			expect(glyphs(days!)[0]).toBe("Dec 28: off off off off ? on on");
			expect(frameOf(days!).caption).toEqual(["Jan 1 – Jan 3", "no record for Dec 31–Jan 1: Dec 31–Jan 2 counted together"]);
			expect(partOf(days!, "figure").stats).toEqual([
				{ label: "days ridden", value: "2 of 2" },
				{ label: "no record", value: "1 day" },
			]);
		});
	});

	describe("which view offers what", () => {
		const rows = parseRides(readFileSync(DEFAULT_CSV, "utf8"));
		const TODAY = rows.at(-1)!.date;
		test("lifetime: the last 7 days and the miles by month; one more load, the 36 months a month question reads", async () => {
			const { keys, calls } = await offers(LIFETIME, rows, TODAY);
			expect(keys).toEqual(["week", "months"]);
			expect(calls).toEqual(["totals{}", 'week{"ago":0}', 'months{"months":36}']);
		});
		test("the last 7 days: this month's days and the miles by month", async () => {
			expect((await offers(BY_DAY, rows, TODAY)).keys).toEqual(["days", "months"]);
		});
		test("this month: its days and the last 7; last month: the last 7 and the miles by month", async () => {
			expect((await offers({ ...LIFETIME, period: "this_month" }, rows, TODAY)).keys).toEqual(["days", "week"]);
			const last = await offers({ ...LIFETIME, period: "last_month" }, rows, TODAY);
			expect(last.keys).toEqual(["week", "months"]);
			expect(last.calls.filter((c) => c.startsWith("week"))).toEqual(['week{"ago":0}']);
		});
		test("the best days and a month the log can't see: neither", async () => {
			expect((await offers({ verb: "list", sort: "top" }, rows, TODAY)).keys).toEqual([]);
			expect((await offers({ ...LIFETIME, month: "2025-06" }, rows, TODAY)).keys).toEqual(["week"]);
		});
		test("with CHAT_SHOW off, nothing more is loaded or offered", async () => {
			const life = await offers(LIFETIME, rows, TODAY, false);
			expect(life.calls).toEqual(["totals{}", 'week{"ago":0}']);
			expect(life.keys).toEqual(["week"]);
			const week = await offers(BY_DAY, rows, TODAY, false);
			expect(week.calls).toEqual(["totals{}", 'week{"ago":0}']);
			expect(week.keys).toEqual(["total"]);
		});
		test("their ids are rides.months and rides.days, never the default; their words ground", async () => {
			const book = offerBook();
			let n = 0;
			const { o } = await offers(BY_DAY, rows, TODAY);
			const { listed } = book.take(o, () => `w${++n}`);
			expect(listed).toEqual([
				{ id: "rides.week", type: "rows", label: "last 7 days, day by day", default: true },
				{ id: "rides.days", type: "grid+figure", label: "days ridden this month" },
				{ id: "rides.months", type: "figure+chart", label: expect.stringMatching(/^[\d,]+\.\d mi this year(?: \(not exact\))?, by month$/) },
			]);
			// The repo's log moves nightly: the chart's last month as it says it.
			const [, latest] = /· ([\d.,]+) mi$/.exec(partOf(o.others[1]!.widget, "chart").ends![1])!;
			expect(ungrounded(`I rode ${latest} miles this month.`, book.texts())).toEqual([]);
		});
	});
});
