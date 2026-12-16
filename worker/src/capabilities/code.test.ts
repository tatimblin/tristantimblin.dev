import { describe, expect, test } from "bun:test";
import { REGISTRY } from ".";
import { ungrounded } from "../ai/grounding";
import { memoryLoader } from "../core/source";
import { localDate } from "@whois/domain/time";
import { testLoader } from "../../test-support/data-stub";

/** Runs code on the stand-in Data Worker, as of `today`. */
async function run(input: Record<string, unknown>, today = "2026-12-12") {
	const call = REGISTRY.call("code", input, today);
	if (!call) throw new Error(`doesn't parse: ${JSON.stringify(input)}`);
	return REGISTRY.run(call, { load: testLoader({ today }), today });
}

/** Runs code with `empty` Data Worker tools answering nothing. */
const runEmpty = (input: Record<string, unknown>, empty: string, today = "2026-12-12") =>
	REGISTRY.run(REGISTRY.call("code", input, today)!, { load: testLoader({ today, empty: [empty] }), today });

/** Runs code with no Data Worker at all: every load throws. */
const runUnreachable = (input: Record<string, unknown>, today = "2026-12-12") =>
	REGISTRY.run(REGISTRY.call("code", input, today)!, { load: memoryLoader(() => ""), today });

/** No card, and the model told why (`none`): never a count. */
function expectNone(o: Awaited<ReturnType<typeof run>>, text: string) {
	expect(o.ok).toBe(true);
	expect(o.text).toBe(text);
	expect(o.widgets).toEqual([]);
	expect(JSON.parse(o.content).data).toMatchObject({ card: null, note: expect.stringContaining("No card") });
}

/** The load threw (`null`): it says it can't reach the data, no card. */
function expectUnreachable(o: Awaited<ReturnType<typeof run>>) {
	expect(o.ok).toBe(false);
	expect(o.text).toBe("I can't reach my GitHub log right now.");
	expect(o.widgets).toEqual([]);
}

/** The words are grounded in the facts and the card's own text. */
const grounded = (o: Awaited<ReturnType<typeof run>>) => ungrounded(o.text, [...o.facts, ...o.widgets.map((w) => w.text)]);

describe("code", () => {
	test("this week, partial: contributions so far, the busiest day, a tally card", async () => {
		// Saturday Dec 12, 2026: the nightly read has today, barely begun.
		const o = await run({ measure: "contributions", period: "this_week" });
		expect(o.ok).toBe(true);
		expect(o.text).toBe("This week, through Dec 12, I've made 15 contributions.");
		const w = o.widgets[0]!;
		expect(w.kind).toBe("tally");
		expect(w.data).toMatchObject({
			name: "github",
			title: "GitHub · this week",
			value: 15,
			window: { from: "2026-12-07", to: "2026-12-13", through: "2026-12-12", partial: true, rolling: false },
			items: [
				{ label: "active days", value: "5" },
				{ label: "busiest day", value: "Dec 7 (5)" },
			],
		});
		expect(w.data).not.toHaveProperty("compare");
		expect(grounded(o)).toEqual([]);
	});
	test("on Sunday this week isn't over: today is only the nightly read's first hours", async () => {
		const o = await run({ measure: "contributions", period: "this_week" }, "2026-12-13");
		expect(o.text).toBe("This week, through Dec 13, I've made 15 contributions.");
		expect(o.widgets[0]!.data).toMatchObject({ window: { through: "2026-12-13", partial: true } });
	});
	test("last week, whole: active days, the difference of two sums", async () => {
		const calls: { source: string; tool: string; input: Record<string, unknown> }[] = [];
		const call = REGISTRY.call("code", { measure: "days", period: "last_week" }, "2026-12-12")!;
		const o = await REGISTRY.run(call, { load: testLoader({ today: "2026-12-12", calls }), today: "2026-12-12" });
		expect(o.text).toBe("Last week (Nov 30 – Dec 6), I was active on 5 days.");
		expect(o.widgets[0]!.data).toMatchObject({ title: "GitHub · last week", value: 5, window: { partial: false, through: "2026-12-06" } });
		expect(calls.map((c) => c.input.days)).toEqual([1, 13, 6]);
		expect(grounded(o)).toEqual([]);
	});
	test("the last 30 days, rolling: compared with the 30 days before", async () => {
		const o = await run({ measure: "contributions", period: "last_30_days" });
		const d = o.widgets[0]!.data as { value: number; compare: { label: string; value: number; delta: number }; window: unknown };
		expect(d.window).toMatchObject({ from: "2026-11-12", to: "2026-12-11", rolling: true, partial: false });
		expect(d.compare.label).toBe("the 30 days before");
		expect(d.compare.delta).toBe(d.value - d.compare.value);
		expect(o.text).toStartWith(`In the last 30 days (Nov 12 – Dec 11), I made ${d.value} contributions. That's `);
		expect(grounded(o)).toEqual([]);
	});
	test("the last 7 days end yesterday (today is only begun): the same as the 7 days before", async () => {
		const o = await run({ measure: "contributions", period: "last_7_days" });
		expect(o.text).toBe("In the last 7 days (Dec 5 – Dec 11), I made 15 contributions. That's the same as the 7 days before.");
	});
	test("an empty log: no card, and why", async () => {
		expectNone(await runEmpty({ measure: "contributions", period: "this_week" }, "github.contributions"), "My GitHub log is empty right now.");
	});
	test("no Data Worker: it can't reach it, no card", async () => {
		expectUnreachable(await runUnreachable({ measure: "contributions", period: "last_7_days" }));
	});
	test("a strict tool, enums only; a topic with its suggestion and its free questions", () => {
		const def = REGISTRY.tools("2026-12-12").find((t) => t.name === "code")!;
		expect(def.input_schema).toMatchObject({ required: ["measure", "period"], additionalProperties: false });
		expect(REGISTRY.topical.map((c) => c.name)).toContain("code");
		expect(REGISTRY.suggestion("how many GitHub contributions this week?", "2026-12-12")).toEqual({
			id: "code.week",
			calls: [{ name: "code", input: { measure: "contributions", period: "this_week" } }],
		});
		expect(REGISTRY.suggestion("How many days were you active on GitHub last week?", "2026-12-12")).toMatchObject({ calls: [{ name: "code", input: { measure: "days", period: "last_week" } }] });
		// Months, gym measures: not a call.
		for (const bad of [{ measure: "workouts", period: "this_week" }, { measure: "days", period: "this_month" }, { source: "code" }])
			expect(REGISTRY.call("code", bad, "2026-12-12"), JSON.stringify(bad)).toBeNull();
	});
});

test("today is San Francisco's date, not UTC's", () => {
	// 5pm Sunday in San Francisco is already Monday in UTC.
	expect(localDate(new Date("2026-12-14T01:00:00Z"))).toBe("2026-12-13");
	expect(localDate(new Date("2026-12-14T09:00:00Z"))).toBe("2026-12-14");
});

