// The model path, off by default (AI_ENABLED in wrangler.jsonc, plus the
// ANTHROPIC_API_KEY secret). One model, Claude Sonnet 5.5, does both jobs:
//
//   1. It reads the question and calls the tools it needs (or none).
//   2. It writes one or two lines from what the tools returned.
//
// Any number in its words that isn't in the tool results sends the answer back
// to the templates (src/core/write.ts), and any failure (an error, a refusal,
// a cut-off reply) sends the question to keyword routing (src/core/route.ts).
//
// It hasn't run against the live API yet: the request shapes follow the
// Anthropic TypeScript SDK and its docs, read on 2026-12-12.

import Anthropic from "@anthropic-ai/sdk";
import type { Model, ModelStep } from "../core/ask";
import type { ToolName } from "../core/events";
import type { ToolCall } from "../core/route";
import { toolText } from "../core/write";

export const MODEL = "claude-sonnet-5-5";

/** Sends one request. The Worker passes the SDK's create; tests pass a fake. */
export type CreateMessage = (params: Anthropic.Beta.MessageCreateParamsNonStreaming) => Promise<Anthropic.Beta.BetaMessage>;

/** The SDK's create, with a short timeout so a visitor never waits long. */
export function anthropicCreate(apiKey: string): CreateMessage {
	const client = new Anthropic({ apiKey, timeout: 20_000, maxRetries: 1 });
	return (params) => client.beta.messages.create(params);
}

/** Longest reply we'll show; anything longer goes back to the templates. */
const MAX_REPLY = 600;

/** The months the rides tool takes: the last 18, newest first. */
export function recentMonths(today: string, n = 18): string[] {
	let [y, m] = today.split("-").map(Number) as [number, number];
	const out: string[] = [];
	for (let i = 0; i < n; i++) {
		out.push(`${y}-${String(m).padStart(2, "0")}`);
		if (--m === 0) [y, m] = [y - 1, 12];
	}
	return out;
}

/** Every number written as digits in a text, commas dropped ("1,727.6" → "1727.6"). */
export const numbersIn = (s: string) => (s.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) => n.replace(/,/g, ""));

/** True when every number in `text` also appears in one of the sources.
 *  "1,727.6" in the text matches "1727.594063" in the data too, by rounding
 *  the data's numbers the way the templates do. */
export function numbersCheck(text: string, sources: string[]): boolean {
	const allowed = new Set<string>();
	for (const s of sources)
		for (const n of numbersIn(s)) {
			allowed.add(n);
			const x = Number(n);
			if (Number.isFinite(x)) {
				allowed.add(x.toFixed(1));
				allowed.add(String(Math.round(x)));
			}
		}
	return numbersIn(text).every((n) => allowed.has(n));
}

export const SYSTEM = [
	"You are an uploaded copy of Tristan Timblin, a software engineer in San Francisco, answering visitors in a terminal on his personal site.",
	"So far you know two things about him, and only through your tools: his Bay Wheels bike rides and what he is playing on Spotify.",
	"Use a tool whenever a question touches either one, even when you think you know the answer.",
	"For anything else, say in one sentence that you don't know about that yet and only know his rides and his music. Never make up facts about him.",
	"Reply as Tristan, in the first person, in one or two short, plain sentences. A small card with the numbers appears under your reply, so pick the one or two facts that answer the question.",
	"Use only numbers that appear in the tool results. No emoji, lists, markdown or exclamation marks.",
].join(" ");

export function tools(today: string): Anthropic.Beta.BetaTool[] {
	return [
		{
			name: "rides",
			description:
				"Tristan's Bay Wheels bike riding, from his ride log. With month \"all\": lifetime miles, rides and average speed, plus the last 7 days. With a month: that month's miles and rides. The log starts in late 2025.",
			strict: true,
			input_schema: {
				type: "object",
				properties: {
					month: {
						type: "string",
						enum: ["all", ...recentMonths(today)],
						description: "\"all\", or a month as YYYY-MM, worked out from today's date for words like \"last month\".",
					},
				},
				required: ["month"],
				additionalProperties: false,
			},
		},
		{
			name: "now_playing",
			description: "What Tristan is playing on Spotify right now, or the last thing he played.",
			strict: true,
			input_schema: { type: "object", properties: {}, required: [], additionalProperties: false },
		},
	];
}

const textOf = (m: Anthropic.Beta.BetaMessage) =>
	m.content
		.map((b) => (b.type === "text" ? b.text : ""))
		.join("")
		.trim();

/** A reply we can show: there, finished, short, and with no made-up numbers. */
function usable(m: Anthropic.Beta.BetaMessage, sources: string[]): string | null {
	if (m.stop_reason === "refusal" || m.stop_reason === "max_tokens") return null;
	const text = textOf(m);
	if (!text || text.length > MAX_REPLY) return null;
	return numbersCheck(text, sources) ? text : null;
}

function toCall(name: string, input: unknown): ToolCall | null {
	if (name === "now_playing") return { name, args: {} };
	if (name !== "rides") return null;
	const month = (input as { month?: unknown } | null)?.month;
	return { name, args: typeof month === "string" && /^\d{4}-\d{2}$/.test(month) ? { month } : {} };
}

export function claudeModel(create: CreateMessage): Model {
	return async (question, today): Promise<ModelStep | null> => {
		const base = {
			model: MODEL,
			max_tokens: 2000,
			system: SYSTEM,
			tools: tools(today),
			// Low effort suits quick chat answers: little or no thinking first.
			output_config: { effort: "low" as const },
			// If Sonnet 5.5 declines for a policy reason, the API retries on its
			// default fallback model; a decline that stands falls back to keywords.
			betas: ["server-side-fallback-2026-07-01"],
			fallbacks: "default" as const,
		};
		const user: Anthropic.Beta.BetaMessageParam = { role: "user", content: `Today is ${today}.\n\nVisitor: ${question}` };
		const first = await create({ ...base, messages: [user] });
		if (first.stop_reason === "refusal" || first.stop_reason === "max_tokens") return null;

		const uses = first.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
		if (!uses.length) {
			const text = usable(first, [question, today]);
			return text ? { kind: "reply", text } : null;
		}
		const calls: ToolCall[] = [];
		for (const u of uses) {
			const call = toCall(u.name, u.input);
			if (call && !calls.some((c) => c.name === call.name)) calls.push(call);
		}
		if (!calls.length) return null;

		return {
			kind: "tools",
			calls,
			write: async (results, fallback) => {
				const resultFor = (name: string) => results.find((r) => r.name === (name as ToolName));
				const toolResults: Anthropic.Beta.BetaToolResultBlockParam[] = uses.map((u) => {
					const r = resultFor(u.name);
					return r
						? { type: "tool_result", tool_use_id: u.id, content: JSON.stringify({ summary: toolText(r), data: r.result }) }
						: { type: "tool_result", tool_use_id: u.id, content: `There is no tool called ${u.name}.`, is_error: true };
				});
				const second = await create({
					...base,
					messages: [user, { role: "assistant", content: first.content }, { role: "user", content: toolResults }],
				});
				return usable(second, [JSON.stringify(results), fallback, question, today]);
			},
		};
	};
}
