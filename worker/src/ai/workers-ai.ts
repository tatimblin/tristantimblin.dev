// The model path, off by default (AI_ENABLED in wrangler.jsonc). It follows
// the build plan's "AI on Cloudflare" section:
//
//   router: Clef-flash, a decision model that only picks from the tools we
//           list (and their month), or "none". It never writes text.
//   writer: Gemma 4 26B A4B writes one or two lines from the tool results.
//           Any number in its words that isn't in the results sends the
//           answer back to the templates (src/core/write.ts).
//
// Neither has run against a real account yet: the shapes below follow
// Cloudflare's docs for the two models, read on 2026-12-12.

import type { Router, Writer } from "../core/ask";
import { MONTHS } from "../core/format";
import { keywordRoute, type ToolCall } from "../core/route";

/** The part of the Workers AI binding this file uses. */
export interface AiBinding {
	run(model: string, input: unknown, options?: unknown): Promise<unknown>;
}

export const ROUTER_MODEL = "@cf/cloudflare/clef-flash";
export const WRITER_MODEL = "@cf/google/gemma-4-26b-a4b-it";

/** Only take the router's pick when it is at least this sure. */
const MIN_CONFIDENCE = 0.5;

/** The months the router may pick: the last 18, newest first. */
export function recentMonths(today: string, n = 18): string[] {
	let [y, m] = today.split("-").map(Number) as [number, number];
	const out: string[] = [];
	for (let i = 0; i < n; i++) {
		out.push(`${y}-${String(m).padStart(2, "0")}`);
		if (--m === 0) [y, m] = [y - 1, 12];
	}
	return out;
}

type Choice = { type: "choice"; choice: string; confidence: number };

export function clefRouter(ai: AiBinding, gateway?: string): Router {
	return async (question, today) => {
		const months = recentMonths(today);
		const monthCriteria: Record<string, string> = { none: "The question names no month" };
		for (const k of months) {
			const [y, m] = k.split("-").map(Number);
			monthCriteria[k] = `${MONTHS[m! - 1]} ${y}`;
		}
		const res = (await ai.run(
			ROUTER_MODEL,
			{
				model: "clef-flash",
				state: { question, today },
				questions: {
					tool: {
						type: "choice",
						instructions:
							"A visitor asked an uploaded copy of Tristan this question. Which of his data answers it?",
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
			gateway ? { gateway: { id: gateway } } : undefined,
		)) as { answers?: Record<string, Choice> };
		const tool = res.answers?.tool;
		if (!tool || tool.confidence < MIN_CONFIDENCE) return keywordRoute(question, today);
		if (tool.choice === "help") return { kind: "help" };
		if (tool.choice === "none") return { kind: "none" };
		const month = res.answers?.month;
		const monthKey = month && month.choice !== "none" && months.includes(month.choice) ? month.choice : undefined;
		const calls: ToolCall[] = [];
		if (tool.choice === "rides" || tool.choice === "both")
			calls.push({ name: "rides", args: monthKey ? { month: monthKey } : {} });
		if (tool.choice === "now_playing" || tool.choice === "both") calls.push({ name: "now_playing", args: {} });
		return calls.length ? { kind: "tools", calls } : keywordRoute(question, today);
	};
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

const VOICE = [
	"You are an uploaded copy of Tristan Timblin, a software engineer in San Francisco, speaking on his personal site.",
	"Write one or two short, plain sentences in the first person that answer the visitor's question from the tool results only.",
	"Use no number that is not in the results or the draft. No emoji, no exclamation marks, no lists.",
	"If the results don't answer the question, say so plainly.",
].join(" ");

export function gemmaWriter(ai: AiBinding, gateway?: string): Writer {
	return async (question, results, fallback) => {
		const data = JSON.stringify(results);
		const res = (await ai.run(
			WRITER_MODEL,
			{
				messages: [
					{ role: "system", content: VOICE },
					{
						role: "user",
						content: `Question: ${question}\n\nTool results (JSON): ${data}\n\nA plain draft you can improve on: ${fallback}`,
					},
				],
				max_tokens: 160,
				temperature: 0.4,
			},
			gateway ? { gateway: { id: gateway } } : undefined,
		)) as { response?: unknown; choices?: { message?: { content?: unknown } }[] };
		const raw = res.response ?? res.choices?.[0]?.message?.content;
		const text = typeof raw === "string" ? raw.trim() : "";
		if (!text || text.length > 600) return null;
		return numbersCheck(text, [data, fallback, question]) ? text : null;
	};
}
