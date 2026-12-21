import { describe, expect, test } from "bun:test";
import type Anthropic from "@anthropic-ai/sdk";
import type { Transcript } from "@whois/chat-protocol/transcript";
import { historyMessages, historySources } from "./history";
import { fenced } from "./grounding";
import { REGISTRY } from "../capabilities";

const T: Transcript = [
	{
		q: "how far have you biked?",
		rounds: [{ calls: [{ name: "rides", input: { verb: "stats", metric: "miles", by: "total", period: "all_time" } }], results: [{ content: '{"summary":"I\'ve ridden 1,731.8 miles."}' }] }],
		a: "I've ridden 1,731.8 miles.",
	},
	{
		q: "and this week? and in november?",
		rounds: [
			{
				calls: [
					{ name: "rides", input: { verb: "stats", metric: "miles", by: "day", period: "all_time" } },
					{ name: "rides", input: { verb: "stats", metric: "miles", by: "total", period: "all_time", month: "2026-11" } },
				],
				results: [{ content: "week" }, { content: "nov", error: true }],
			},
		],
		a: "",
	},
	{ q: "who are you?", rounds: [], a: "I'm an uploaded copy of Tristan." },
];

type Block = { type: string; id?: string; tool_use_id?: string; cache_control?: unknown; text?: string; is_error?: boolean };
const blocks = (m: Anthropic.Beta.BetaMessageParam) => (typeof m.content === "string" ? [{ type: "text", text: m.content } as Block] : (m.content as Block[]));

describe("historyMessages", () => {
	const msgs = historyMessages(T);
	test("roles alternate, from a user message to an assistant one", () => {
		expect(msgs.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant", "user", "assistant", "user", "assistant", "user", "assistant"]);
	});
	test("every tool_use has its tool_result in the very next message, ids unique and stable", () => {
		const ids: string[] = [];
		msgs.forEach((m, i) => {
			const uses = blocks(m).filter((b) => b.type === "tool_use");
			if (!uses.length) return;
			expect(blocks(msgs[i + 1]!).map((b) => [b.type, b.tool_use_id])).toEqual(uses.map((u) => ["tool_result", u.id]));
			ids.push(...uses.map((u) => u.id!));
		});
		expect(ids).toEqual(["toolu_h0_0_0", "toolu_h1_0_0", "toolu_h1_0_1"]);
		expect(blocks(msgs[6]!)[1]!.is_error).toBe(true);
		expect(JSON.stringify(historyMessages(T))).toBe(JSON.stringify(msgs));
	});
	test("questions fenced, the answers as shown, an empty one never empty, no thinking", () => {
		expect(msgs[0]!.content).toBe(fenced("how far have you biked?"));
		expect(blocks(msgs[3]!)).toMatchObject([{ type: "text", text: "I've ridden 1,731.8 miles." }]);
		expect(blocks(msgs[7]!)[0]!.text).toBe("(no words: the card answered)");
		expect(JSON.stringify(msgs)).not.toContain("thinking");
	});
	test("one cache breakpoint, on the history's last block", () => {
		const marked = msgs.flatMap((m, i) => blocks(m).flatMap((b, j) => (b.cache_control ? [[i, j]] : [])));
		expect(marked).toEqual([[msgs.length - 1, 0]]);
		expect(blocks(msgs.at(-1)!)[0]!.cache_control).toEqual({ type: "ephemeral" });
	});
	test("a turn renders the same whatever comes after it", () => {
		const shorter = historyMessages(T.slice(0, 2));
		const strip = (ms: Anthropic.Beta.BetaMessageParam[]) => JSON.stringify(ms).replace(/,"cache_control":\{"type":"ephemeral"\}/g, "");
		expect(strip(msgs).startsWith(strip(shorter).slice(0, -1))).toBe(true);
	});
	test("no history, no messages", () => expect(historyMessages([])).toEqual([]));
	test("a verb's capability's call goes back as the verb the model made: its source, its args, no unset ones", () => {
		const uses = historyMessages(T, REGISTRY.toolUse)
			.flatMap(blocks)
			.filter((b) => b.type === "tool_use")
			.map((b) => [(b as { name: string }).name, (b as { input: unknown }).input]);
		expect(uses[0]).toEqual(["stats", { source: "rides", metric: "miles", by: "total", period: "all_time" }]);
	});
});

test("historySources: every earlier tool result", () => {
	expect(historySources(T)).toEqual(['{"summary":"I\'ve ridden 1,731.8 miles."}', "week", "nov"]);
});
