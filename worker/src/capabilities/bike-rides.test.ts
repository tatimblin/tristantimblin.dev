import { describe, expect, test } from "bun:test";
import { REGISTRY } from ".";
import { ungrounded } from "../ai/shared";
import { monthsSince } from "../core/format";
import { parseRides, rides } from "../tools/biking";
import { bikeRides, EARLIEST_MONTH, rideMonths, ridesText, weekText } from "./bike-rides";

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
const r = rides(parseRides(CSV))!;
const cap = bikeRides as unknown as {
	toWidget: (r: unknown, input: { view: string }) => { data: { items: { label: string; value?: string; detail?: string }[]; caption?: string } };
	toModel: (r: unknown) => Record<string, any>;
	facts: (r: unknown) => (string | number)[];
};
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
		const full = rides(parseRides(CSV.replace("2026-12-08,", "2026-12-07,1126,1714.0,618000\n2026-12-08,")))!;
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
		expect(REGISTRY.call("rides", { month: "2025-06" }, TODAY)).toEqual({ name: "rides", input: { month: "2025-06", view: "total" } });
		expect(REGISTRY.call("rides", { month: "2024-10" }, TODAY)).toBeNull();
		expect(REGISTRY.call("rides", { month: "2027-01" }, TODAY)).toBeNull();
		const june = rides(parseRides(CSV), { month: "2025-06" });
		expect(ridesText(june, { month: "2025-06" })).toStartWith("My ride log only starts on November 22, 2025, so I can't see June 2025.");
	});
	test("monthsSince", () => {
		expect(monthsSince("2025-02-10", "2024-11")).toEqual(["2025-02", "2025-01", "2024-12", "2024-11"]);
		expect(monthsSince("2024-11-01", "2024-11")).toEqual(["2024-11"]);
	});
});
