import { describe, expect, test } from "bun:test";
import type Anthropic from "@anthropic-ai/sdk";
import type { ModelStep } from "../core/ask";
import { claudeModel, MODEL, numbersCheck, recentMonths, tools, type CreateMessage } from "./claude";

const TODAY = "2026-12-12";

/** A fake create that answers each request in turn and keeps what it was sent. */
const fake = (...answers: Partial<Anthropic.Beta.BetaMessage>[]) => {
	const sent: Anthropic.Beta.MessageCreateParamsNonStreaming[] = [];
	const create: CreateMessage = async (params) => {
		sent.push(structuredClone(params));
		const a = answers[sent.length - 1];
		if (!a) throw new Error("no more answers");
		return { stop_reason: "end_turn", content: [], ...a } as Anthropic.Beta.BetaMessage;
	};
	return { create, sent };
};
const text = (t: string) => ({ type: "text", text: t, citations: null }) as Anthropic.Beta.BetaTextBlock;
const use = (name: string, input: unknown, id = `toolu_${name}`) =>
	({ type: "tool_use", id, name, input }) as Anthropic.Beta.BetaToolUseBlock;

const RIDES = {
	name: "rides" as const,
	result: { miles: 1727.594063, rides: 1133, mph: 7.9, since: "2025-11-22", week: [{ date: "2026-12-11", miles: 15.2 }] },
} as never;

test("recentMonths", () => {
	expect(recentMonths("2026-02-10", 3)).toEqual(["2026-02", "2026-01", "2025-12"]);
});

test("numbersCheck rounds the data the way the templates do", () => {
	const src = [JSON.stringify({ miles: 1727.594063, rides: 1133 })];
	expect(numbersCheck("I've ridden 1,727.6 miles over 1,133 rides.", src)).toBe(true);
	expect(numbersCheck("About 1,728 miles.", src)).toBe(true);
	expect(numbersCheck("About 1,800 miles.", src)).toBe(false);
	expect(numbersCheck("No numbers at all.", [])).toBe(true);
});

test("the tools are strict, with the month as a closed list", () => {
	const [rides, music] = tools(TODAY) as [Anthropic.Beta.BetaTool, Anthropic.Beta.BetaTool];
	expect(rides.strict).toBe(true);
	expect(music.strict).toBe(true);
	const month = (rides.input_schema.properties as { month: { enum: string[] } }).month;
	expect(month.enum.slice(0, 3)).toEqual(["all", "2026-12", "2026-11"]);
	expect(rides.input_schema.additionalProperties).toBe(false);
});

describe("claudeModel", () => {
	test("the request: Sonnet 5.5, low effort, auto tool choice, default fallback", async () => {
		const { create, sent } = fake({ content: [text("Hi.")] });
		await claudeModel(create)("hello", TODAY);
		const p = sent[0]!;
		expect(p.model).toBe(MODEL);
		expect(p.output_config).toEqual({ effort: "low" });
		expect(p.tool_choice).toBeUndefined();
		expect(p.thinking).toBeUndefined();
		expect(p.fallbacks).toBe("default");
		expect(p.betas).toEqual(["server-side-fallback-2026-07-01"]);
		expect(p.messages).toEqual([{ role: "user", content: "Today is 2026-12-12.\n\nVisitor: hello" }]);
	});

	test("tool calls become the route, and the second request writes the reply", async () => {
		const firstContent = [use("rides", { month: "2026-11" }), use("now_playing", {})];
		const { create, sent } = fake(
			{ stop_reason: "tool_use", content: firstContent },
			{ content: [text("I rode 1,727.6 miles all told.")] },
		);
		const step = (await claudeModel(create)("bikes and tunes in november?", TODAY)) as Extract<ModelStep, { kind: "tools" }>;
		expect(step.kind).toBe("tools");
		expect(step.calls).toEqual([
			{ name: "rides", args: { month: "2026-11" } },
			{ name: "now_playing", args: {} },
		]);
		const music = { name: "now_playing" as const, result: null };
		expect(await step.write([RIDES, music], "fallback")).toBe("I rode 1,727.6 miles all told.");
		const second = sent[1]!.messages;
		expect(second[1]).toEqual({ role: "assistant", content: firstContent });
		const results = second[2]!.content as Anthropic.Beta.BetaToolResultBlockParam[];
		expect(results.map((r) => r.tool_use_id)).toEqual(["toolu_rides", "toolu_now_playing"]);
		expect(JSON.parse(results[1]!.content as string)).toEqual({
			summary: "I can't hear my music right now: the Spotify feed didn't answer.",
			data: null,
		});
	});

	test("rides with month \"all\" asks for the lifetime numbers", async () => {
		const { create } = fake({ stop_reason: "tool_use", content: [use("rides", { month: "all" })] });
		const step = (await claudeModel(create)("how far all time", TODAY)) as Extract<ModelStep, { kind: "tools" }>;
		expect(step.calls).toEqual([{ name: "rides", args: {} }]);
	});

	test("a reply with a made-up number goes back to the templates", async () => {
		const { create } = fake(
			{ stop_reason: "tool_use", content: [use("rides", { month: "all" })] },
			{ content: [text("I've ridden 2,000 miles.")] },
		);
		const step = (await claudeModel(create)("how far", TODAY)) as Extract<ModelStep, { kind: "tools" }>;
		expect(await step.write([RIDES], "fallback")).toBeNull();
	});

	test("a refusal or a cut-off reply is never shown", async () => {
		for (const stop_reason of ["refusal", "max_tokens"] as const) {
			expect(await claudeModel(fake({ stop_reason, content: [text("No.")] }).create)("hello", TODAY)).toBeNull();
			const { create } = fake({ stop_reason: "tool_use", content: [use("rides", { month: "all" })] }, { stop_reason, content: [text("Hm")] });
			const step = (await claudeModel(create)("how far", TODAY)) as Extract<ModelStep, { kind: "tools" }>;
			expect(await step.write([RIDES], "fallback")).toBeNull();
		}
	});

	test("a plain reply with no tools", async () => {
		const { create } = fake({ content: [text("I don't know about that yet.")] });
		expect(await claudeModel(create)("favorite food?", TODAY)).toEqual({ kind: "reply", text: "I don't know about that yet." });
		const long = fake({ content: [text("x".repeat(601))] });
		expect(await claudeModel(long.create)("favorite food?", TODAY)).toBeNull();
	});

	test("an unknown tool alone gives up; an API error propagates to the core", async () => {
		expect(await claudeModel(fake({ stop_reason: "tool_use", content: [use("weather", {})] }).create)("rain?", TODAY)).toBeNull();
		const broken: CreateMessage = async () => {
			throw new Error("overloaded");
		};
		await expect(claudeModel(broken)("hello", TODAY)).rejects.toThrow("overloaded");
	});
});
