// The Worker's log, read for what the stream doesn't carry: what each turn
// cost, which model answered, and how (claude_reply's `used` and `reason`).
// Every line a turn logs carries its conversation's `cid` and `turn`
// (worker/README.md "Logs"), and the stream's signed `state` carries the
// same cid and the turn count, so a turn's lines are found by those two.
//
// The log is whatever `wrangler dev` printed, saved to a file (`| tee`):
// each line holding a JSON object with an `event` is read, anything else
// (wrangler's own chatter, prefixes before the JSON) is skipped.

import { readFileSync } from "node:fs";
import { costMicros } from "../src/budget/pricing";

export interface LogLine {
	event: string;
	cid?: string;
	turn?: number;
	[k: string]: unknown;
}

/** Every JSON event line in a log's text. */
export function parseLog(text: string): LogLine[] {
	const out: LogLine[] = [];
	for (const raw of text.split(/\r?\n/)) {
		const at = raw.indexOf("{");
		if (at < 0) continue;
		try {
			const o = JSON.parse(raw.slice(at)) as unknown;
			if (o && typeof o === "object" && typeof (o as LogLine).event === "string") out.push(o as LogLine);
		} catch {
			// not a JSON line
		}
	}
	return out;
}

export const readLog = (path: string): LogLine[] => {
	try {
		return parseLog(readFileSync(path, "utf8"));
	} catch {
		return [];
	}
};

export interface TurnLog {
	/** What the turn cost: the budget's settle, or priced here from the
	 *  usage lines when there's no budget line. */
	costMicros?: number;
	costFrom?: "budget" | "usage";
	/** The models its requests ran on. */
	models: string[];
	/** claude_reply's verdict: model, template or decline, and why not the model. */
	used?: string;
	reason?: string;
	ungrounded?: string[];
	tokens?: { input: number; output: number; cacheRead: number; cacheWrite: number };
}

const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** One turn's lines, by its conversation and number. */
export function turnLog(lines: LogLine[], cid: string, turn: number): TurnLog | null {
	const mine = lines.filter((l) => l.cid === cid && l.turn === turn);
	if (!mine.length) return null;
	const usage = mine.filter((l) => l.event === "claude_usage");
	const budget = mine.find((l) => l.event === "budget" && typeof l.actualMicros === "number" && !l.refused);
	const reply = mine.find((l) => l.event === "claude_reply");
	const out: TurnLog = { models: [...new Set(usage.map((l) => l.model).filter((m): m is string => typeof m === "string"))] };
	if (budget) {
		out.costMicros = n(budget.actualMicros);
		out.costFrom = "budget";
	} else if (usage.length) {
		out.costMicros = usage.reduce((s, l) => s + costMicros(typeof l.model === "string" ? l.model : null, l as never), 0);
		out.costFrom = "usage";
	}
	if (reply) {
		if (typeof reply.used === "string") out.used = reply.used;
		if (typeof reply.reason === "string") out.reason = reply.reason;
		if (Array.isArray(reply.ungrounded)) out.ungrounded = reply.ungrounded.map(String);
		out.tokens = { input: n(reply.input_tokens), output: n(reply.output_tokens), cacheRead: n(reply.cache_read_input_tokens), cacheWrite: n(reply.cache_creation_input_tokens) };
	}
	return out;
}
