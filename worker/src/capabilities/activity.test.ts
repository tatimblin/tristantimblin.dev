import { describe, expect, test } from "bun:test";
import { REGISTRY } from ".";
import { ungrounded } from "../ai/shared";
import { memoryLoader } from "../core/source";
import { dataStub } from "../tools/data-stub";

/** Runs activity on the stand-in Data Worker, as of `today`. */
async function run(input: Record<string, unknown>, today = "2026-12-12") {
	const call = REGISTRY.call("activity", input, today);
	if (!call) throw new Error(`doesn't parse: ${JSON.stringify(input)}`);
	return REGISTRY.run(call, { load: memoryLoader(() => "", { rpc: dataStub(today) }), today });
}

/** The words are grounded in the facts and the card's own text. */
const grounded = (o: Awaited<ReturnType<typeof run>>) => ungrounded(o.text, [...o.facts, ...o.widgets.map((w) => w.text)]);

describe("activity: gym", () => {
	test("this week, partial: days trained so far, out of those planned, a tally card", async () => {
		// Saturday Dec 12, 2026: the log runs through Friday Dec 11.
		const o = await run({ source: "gym", measure: "days", period: "this_week" });
		expect(o.ok).toBe(true);
		expect(o.text).toBe("This week, through Dec 11, I've trained on 3 days. I'd planned 4 days so far.");
		expect(o.widgets).toHaveLength(1);
		const w = o.widgets[0]!;
		expect(w.kind).toBe("tally");
		expect(w.data).toMatchObject({
			name: "hevy",
			title: "gym · this week",
			value: 3,
			display: "3",
			window: { from: "2026-12-07", to: "2026-12-13", through: "2026-12-11", partial: true, rolling: false },
			target: { label: "planned so far", value: 4 },
		});
		expect(grounded(o)).toEqual([]);
	});
	test("last week, whole: workouts", async () => {
		const o = await run({ source: "gym", measure: "workouts", period: "last_week" });
		expect(o.text).toBe("Last week (Nov 30 – Dec 6), I logged 4 workouts.");
		expect(o.widgets[0]!.data).toMatchObject({ title: "gym · last week", value: 4, window: { partial: false } });
		expect(grounded(o)).toEqual([]);
	});
	test("on a Monday this week has nothing in the log yet: no card, and why", async () => {
		const o = await run({ source: "gym", measure: "days", period: "this_week" }, "2026-12-14");
		expect(o.widgets).toEqual([]);
		expect(o.text).toContain("runs through yesterday");
	});
	test("no Data Worker: it can't reach it, no card", async () => {
		const call = REGISTRY.call("activity", { source: "gym", measure: "days", period: "this_week" }, "2026-12-12")!;
		const o = await REGISTRY.run(call, { load: memoryLoader(() => ""), today: "2026-12-12" });
		expect(o.ok).toBe(false);
		expect(o.text).toBe("I can't reach my activity data right now.");
		expect(o.widgets).toEqual([]);
	});
	test("a strict tool, enums only; not in the opening or the suggestions", () => {
		const def = REGISTRY.tools("2026-12-12").find((t) => t.name === "activity")!;
		expect(def.input_schema).toMatchObject({ required: ["source", "measure", "period"], additionalProperties: false });
		expect(REGISTRY.topical.map((c) => c.name)).not.toContain("activity");
	});
});
