import { describe, expect, test } from "bun:test";
import { clefRouter, gemmaWriter, numbersCheck, recentMonths, ROUTER_MODEL, WRITER_MODEL, type AiBinding } from "./workers-ai";

const TODAY = "2026-12-12";
const fakeAi = (answer: (model: string, input: any) => unknown) => {
	const calls: { model: string; input: any; options: unknown }[] = [];
	const ai: AiBinding = {
		run: async (model, input, options) => {
			calls.push({ model, input, options });
			return answer(model, input);
		},
	};
	return { ai, calls };
};
const choice = (c: string, confidence = 0.9) => ({ type: "choice", choice: c, probabilities: { [c]: confidence }, confidence });

test("recentMonths", () => {
	expect(recentMonths("2026-02-10", 3)).toEqual(["2026-02", "2026-01", "2025-12"]);
});

describe("clefRouter", () => {
	test("asks Clef-flash two choice questions and maps its answers", async () => {
		const { ai, calls } = fakeAi(() => ({ answers: { tool: choice("rides"), month: choice("2026-11") } }));
		expect(await clefRouter(ai, "gw")("how much did I ride last month", TODAY)).toEqual({
			kind: "tools",
			calls: [{ name: "rides", args: { month: "2026-11" } }],
		});
		expect(calls[0]!.model).toBe(ROUTER_MODEL);
		expect(calls[0]!.input.model).toBe("clef-flash");
		expect(Object.keys(calls[0]!.input.questions)).toEqual(["tool", "month"]);
		expect(calls[0]!.options).toEqual({ gateway: { id: "gw" } });
	});
	test("both, help, none", async () => {
		let { ai } = fakeAi(() => ({ answers: { tool: choice("both"), month: choice("none") } }));
		expect(await clefRouter(ai)("q", TODAY)).toEqual({
			kind: "tools",
			calls: [
				{ name: "rides", args: {} },
				{ name: "now_playing", args: {} },
			],
		});
		({ ai } = fakeAi(() => ({ answers: { tool: choice("help"), month: choice("none") } })));
		expect(await clefRouter(ai)("q", TODAY)).toEqual({ kind: "help" });
		({ ai } = fakeAi(() => ({ answers: { tool: choice("none"), month: choice("none") } })));
		expect(await clefRouter(ai)("q", TODAY)).toEqual({ kind: "none" });
	});
	test("unsure or a month it wasn't offered: keywords and no month", async () => {
		let { ai } = fakeAi(() => ({ answers: { tool: choice("none", 0.3) } }));
		expect(await clefRouter(ai)("how far have you biked", TODAY)).toEqual({ kind: "tools", calls: [{ name: "rides", args: {} }] });
		({ ai } = fakeAi(() => ({ answers: { tool: choice("rides"), month: choice("1999-01") } })));
		expect(await clefRouter(ai)("q", TODAY)).toEqual({ kind: "tools", calls: [{ name: "rides", args: {} }] });
	});
});

describe("numbersCheck", () => {
	const data = JSON.stringify({ miles: 1727.594063074, rides: 1133, week: [{ date: "2026-12-05", miles: 2.1 }] });
	test("rounded numbers from the data pass", () => {
		expect(numbersCheck("I've ridden 1,727.6 miles over 1,133 rides.", [data])).toBe(true);
		expect(numbersCheck("On Dec 5 I rode 2.1 miles.", [data])).toBe(true);
		expect(numbersCheck("No numbers at all.", [data])).toBe(true);
	});
	test("an invented number fails", () => {
		expect(numbersCheck("I've ridden 2,000 miles.", [data])).toBe(false);
		expect(numbersCheck("about 40 rides a month", [data])).toBe(false);
	});
});

describe("gemmaWriter", () => {
	const results = [{ name: "rides" as const, result: null }];
	test("uses Gemma's words when its numbers check out", async () => {
		const { ai, calls } = fakeAi(() => ({ response: "  I haven't logged a ride lately.  " }));
		expect(await gemmaWriter(ai)("q", results, "draft")).toBe("I haven't logged a ride lately.");
		expect(calls[0]!.model).toBe(WRITER_MODEL);
	});
	test("reads the chat-completions shape too", async () => {
		const { ai } = fakeAi(() => ({ choices: [{ message: { content: "Fine." } }] }));
		expect(await gemmaWriter(ai)("q", results, "draft")).toBe("Fine.");
	});
	test("an invented number or an empty answer falls back", async () => {
		let { ai } = fakeAi(() => ({ response: "I rode 99 miles." }));
		expect(await gemmaWriter(ai)("q", results, "draft")).toBeNull();
		({ ai } = fakeAi(() => ({})));
		expect(await gemmaWriter(ai)("q", results, "draft")).toBeNull();
	});
});
