// The Cloudflare Workers AI model path, the default (AI_PROVIDER "workers-ai"
// in wrangler.jsonc). It needs no API key: the Worker's AI binding is billed
// to the Cloudflare account. It follows the build plan's "AI on Cloudflare"
// section:
//
//   router: Clef-flash, a decision model that only picks from the tools we
//           list (and their month), or "none". It never writes text.
//   writer: Gemma 4 26B A4B writes one or two lines from the tool results.
//
// Anything the router isn't sure of, or that isn't about rides or music, goes
// to keyword routing (src/core/route.ts). Any number in Gemma's words that
// isn't in the results sends the answer back to the templates
// (src/core/write.ts).
//
// Neither has run against a real account yet: the shapes below follow
// Cloudflare's docs for the two models, read on 2026-12-12.

import type { Model, ModelStep } from "../core/ask";
import { monthLabel } from "../core/format";
import type { ToolCall } from "../core/route";
import { MAX_REPLY, numbersCheck, recentMonths } from "./shared";

/** The part of the Workers AI binding this file uses. */
export interface AiBinding {
	run(model: string, input: unknown, options?: unknown): Promise<unknown>;
}

export const ROUTER_MODEL = "@cf/cloudflare/clef-flash";
export const WRITER_MODEL = "@cf/google/gemma-4-26b-a4b-it";

/** Only take the router's pick when it is at least this sure. */
const MIN_CONFIDENCE = 0.5;

type Choice = { type: "choice"; choice: string; confidence: number };

const VOICE = [
	"You are an uploaded copy of Tristan Timblin, a software engineer in San Francisco, speaking on his personal site.",
	"Write one or two short, plain sentences in the first person that answer the visitor's question from the tool results only.",
	"A small card with the numbers appears under your reply, so pick the one or two facts that answer the question.",
	"Use no number that is not in the results or the draft. No emoji, exclamation marks, lists or markdown.",
	"If the results don't answer the question, say so plainly.",
].join(" ");

/** The router: which tools (and month) answer the question, or null for keywords. */
async function route(ai: AiBinding, question: string, today: string, options: unknown): Promise<ToolCall[] | null> {
	const months = recentMonths(today);
	const monthCriteria: Record<string, string> = { none: "The question names no month" };
	for (const k of months) monthCriteria[k] = monthLabel(k);
	const res = (await ai.run(
		ROUTER_MODEL,
		{
			model: "clef-flash",
			state: { question, today },
			questions: {
				tool: {
					type: "choice",
					instructions: "A visitor asked an uploaded copy of Tristan this question. Which of his data answers it?",
					criteria: {
						rides: "His Bay Wheels bike riding: miles, rides, speed, commuting",
						now_playing: "What he is listening to on Spotify right now",
						both: "Both his bike riding and his music",
						help: "What this copy of him can do or knows about",
						none: "Anything else",
					},
				},
				month: {
					type: "choice",
					instructions: "Which month, if any, does the question ask about? Use today's date for words like last month.",
					criteria: monthCriteria,
				},
			},
		},
		options,
	)) as { answers?: Record<string, Choice> } | null;
	const tool = res?.answers?.tool;
	// Unsure, "help" and "none" all go to keyword routing, which has the
	// help text and the "I only know rides and music" answer.
	if (!tool || !(tool.confidence >= MIN_CONFIDENCE)) return null;
	const month = res?.answers?.month;
	const monthKey = month && month.choice !== "none" && months.includes(month.choice) ? month.choice : undefined;
	const calls: ToolCall[] = [];
	if (tool.choice === "rides" || tool.choice === "both") calls.push({ name: "rides", args: monthKey ? { month: monthKey } : {} });
	if (tool.choice === "now_playing" || tool.choice === "both") calls.push({ name: "now_playing", args: {} });
	return calls.length ? calls : null;
}

export function workersAiModel(ai: AiBinding, gateway?: string): Model {
	const options = gateway ? { gateway: { id: gateway } } : undefined;
	return async (question, today): Promise<ModelStep | null> => {
		const calls = await route(ai, question, today, options);
		if (!calls) return null;
		return {
			kind: "tools",
			calls,
			write: async (results, fallback) => {
				const data = JSON.stringify(results);
				const res = (await ai.run(
					WRITER_MODEL,
					{
						messages: [
							{ role: "system", content: VOICE },
							{
								role: "user",
								content: `Today is ${today}.\n\nQuestion: ${question}\n\nTool results (JSON): ${data}\n\nA plain draft you can improve on: ${fallback}`,
							},
						],
						max_completion_tokens: 160,
						temperature: 0.4,
					},
					options,
				)) as { response?: unknown; choices?: { message?: { content?: unknown } }[] } | null;
				const raw = res?.choices?.[0]?.message?.content ?? res?.response;
				const text = typeof raw === "string" ? raw.trim() : "";
				if (!text || text.length > MAX_REPLY) return null;
				return numbersCheck(text, [data, fallback, question, today]) ? text : null;
			},
		};
	};
}
