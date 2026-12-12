// Keyword routing: which tools a question needs, with no model at all. It is
// the default, and the fallback whenever the model router fails
// (src/ai/workers-ai.ts).

import type { ToolName } from "./events";
import { MONTHS } from "./format";

export interface ToolCall {
	name: ToolName;
	args: Record<string, string>;
}

export type Route =
	| { kind: "tools"; calls: ToolCall[] }
	| { kind: "help" }
	| { kind: "none" };

const BIKING = /\b(bik(e|es|ed|ing)|rid(e|es|ing)|rode|cycl(e|ed|ing)|miles?|bay ?wheels|lyft|commut\w*|pedal\w*)\b/i;
const MUSIC = /\b(music|listen\w*|song|songs|track|album|artist|playing|spotify|hear\w*|band)\b/i;
const HELP =
	/^\s*(help|\?|what can (you|i) (do|ask)\b.*|what do you know\b.*|who (are|is) (you|this|tristan)\b.*|what are you\??|tell me about (yourself|you|tristan)\b.*)\s*$/i;

/** "november", "nov 2025", "in may", "last month" → "2025-11", relative to
 *  `today` ("YYYY-MM-DD"). A month with no year is its latest one that has
 *  begun. "may" alone counts only after in/during/of/last/this or before a
 *  year, so "may I ask" stays a verb. */
export function parseMonth(q: string, today: string): string | undefined {
	const [ty, tm] = today.split("-").map(Number) as [number, number];
	const key = (y: number, m: number) => `${y}-${String(m).padStart(2, "0")}`;
	if (/\bthis month\b/i.test(q)) return key(ty, tm);
	if (/\blast month\b/i.test(q)) return tm === 1 ? key(ty - 1, 12) : key(ty, tm - 1);
	for (let i = 0; i < 12; i++) {
		const full = MONTHS[i]!.toLowerCase();
		const short = full.slice(0, 3) + (full === "september" ? "t?" : "");
		const name = full === "may" ? "may" : `(?:${full}|${short})`;
		const re = new RegExp(`(?:\\b(in|during|of|last|this)\\s+)?\\b${name}\\b\\.?(?:\\s*,?\\s*(\\d{4}))?`, "i");
		const m = q.match(re);
		if (!m) continue;
		if (full === "may" && !m[1] && !m[2]) continue;
		const year = m[2] ? Number(m[2]) : i + 1 <= tm ? ty : ty - 1;
		return key(year, i + 1);
	}
	return undefined;
}

export function keywordRoute(question: string, today: string): Route {
	const q = question.trim();
	if (!q || HELP.test(q)) return { kind: "help" };
	const calls: ToolCall[] = [];
	const month = parseMonth(q, today);
	if (BIKING.test(q)) calls.push({ name: "rides", args: month ? { month } : {} });
	if (MUSIC.test(q)) calls.push({ name: "now_playing", args: {} });
	return calls.length ? { kind: "tools", calls } : { kind: "none" };
}
