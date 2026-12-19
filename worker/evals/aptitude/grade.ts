// Holds each aptitude run's reply to the golden set's own checks (checks.ts
// `grade`): the tools and their arguments as the registry parses them, the
// figures the case's `data` works out, the voice, the length, and the
// grounding (every number and date in the reply is in the tool facts), the
// way the Worker checks it. aptitude asserts on the calls; this reads the
// session log each report links and grades the reply too.
//
//   bun worker/evals/aptitude/grade.ts <report.json | dir>... [--out summary.json]
//
// The tools are replayed in the order the session called them, on the same
// stub data the MCP server answered from (chat.ts), for their facts and
// widgets. How a turn was answered is read from the calls: decline alone is
// the shrug, about alone the help answer, anything else the model's words
// (there is no template fallback outside the Worker).

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { REGISTRY } from "../../src/capabilities";
import type { Ran } from "../../src/core/ask";
import { grade, merge, type CheckResult, type TurnView, type Used } from "../checks";
import { GOLDEN } from "../golden";
import { evalData, session } from "./chat";
import { SERVER } from "./gen";

/** One aptitude test report (aptitude run --json). */
export interface AptitudeReport {
	name: string;
	assertions: { id?: string; description: string; passed: boolean; message?: string }[];
	session_log_path?: string;
	stdout?: string;
}

/** What a session did, read from its log. */
export interface Session {
	today: string;
	calls: { name: string; input: unknown; error: boolean }[];
	/** The words of the last step: what the visitor would be shown. */
	reply: string;
	model?: string;
	/** Seconds from the question to the last message. */
	seconds?: number;
	/** API usage summed over the session's steps. */
	usage: { input: number; output: number; cacheRead: number; cacheWrite: number };
	/** Built-in or foreign tools the model reached for (harness leaks). */
	foreign: string[];
}

type Block = { type: string; name?: string; input?: unknown; text?: string; id?: string; tool_use_id?: string; is_error?: boolean };
type Line = { type?: string; isSidechain?: boolean; timestamp?: string; message?: { id?: string; model?: string; content?: string | Block[]; usage?: Record<string, number> } };

const PREFIX = `mcp__${SERVER}__`;

export function readSession(path: string): Session {
	const lines = readFileSync(path, "utf8")
		.split("\n")
		.filter(Boolean)
		.map((l) => JSON.parse(l) as Line)
		.filter((l) => !l.isSidechain);
	const first = lines.find((l) => l.type === "user" && typeof l.message?.content === "string");
	const today = /^Today is (\d{4}-\d{2}-\d{2})\./.exec(String(first?.message?.content ?? ""))?.[1] ?? "";
	const calls: Session["calls"] = [];
	const byId = new Map<string, Session["calls"][number]>();
	const foreign: string[] = [];
	let reply: string[] = [];
	let model: string | undefined;
	const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
	const seen = new Set<string>();
	let last: string | undefined;
	for (const l of lines) {
		const content = l.message?.content;
		if (l.type === "assistant" && Array.isArray(content)) {
			model = l.message?.model ?? model;
			last = l.timestamp ?? last;
			const mid = l.message?.id;
			if (mid && !seen.has(mid) && l.message?.usage) {
				seen.add(mid);
				const u = l.message.usage;
				usage.input += u.input_tokens ?? 0;
				usage.output += u.output_tokens ?? 0;
				usage.cacheRead += u.cache_read_input_tokens ?? 0;
				usage.cacheWrite += u.cache_creation_input_tokens ?? 0;
			}
			for (const b of content) {
				if (b.type === "tool_use") {
					reply = [];
					if (!b.name?.startsWith(PREFIX)) {
						foreign.push(b.name ?? "?");
						continue;
					}
					const c = { name: b.name.slice(PREFIX.length), input: b.input ?? {}, error: false };
					calls.push(c);
					if (b.id) byId.set(b.id, c);
				} else if (b.type === "text" && b.text?.trim()) reply.push(b.text.trim());
			}
		} else if (l.type === "user" && Array.isArray(content)) {
			for (const b of content) {
				const c = b.type === "tool_result" && b.is_error && b.tool_use_id ? byId.get(b.tool_use_id) : undefined;
				if (c) c.error = true;
			}
		}
	}
	const t0 = first?.timestamp ? Date.parse(first.timestamp) : NaN;
	const seconds = last && !Number.isNaN(t0) ? (Date.parse(last) - t0) / 1000 : undefined;
	return { today, calls, reply: reply.join(" "), ...(model ? { model } : {}), ...(seconds !== undefined ? { seconds } : {}), usage, foreign };
}

/** Why a case failed, in a few words. */
export type FailureKind = "wrong_tool" | "wrong_args" | "declined" | "not_declined" | "wording" | "ungrounded" | "too_long" | "voice" | "no_reply" | "harness";

export interface Graded {
	id: string;
	/** aptitude's own assertions: passed of total, and the ids that failed. */
	aptitude: { passed: number; total: number; failed: string[] };
	golden: { pass: boolean; used: Used; failed: CheckResult[] };
	kinds: FailureKind[];
	calls: string[];
	reply: string;
	model?: string;
	seconds?: number;
	usage?: Session["usage"];
}

function kindsOf(failed: CheckResult[], s: Session, wantsDecline: boolean, expectedNames: string[], ran: string[]): FailureKind[] {
	const k = new Set<FailureKind>();
	if (s.foreign.length) k.add("harness");
	for (const f of failed) {
		if (f.check === "tools" || f.check === "forbid_tools") {
			k.add(expectedNames.some((n) => ran.includes(n)) ? "wrong_args" : s.calls.some((c) => c.name === "decline") ? "declined" : "wrong_tool");
		} else if (f.check === "used") k.add(wantsDecline ? "not_declined" : s.calls.some((c) => c.name === "decline") ? "declined" : "wrong_tool");
		else if (f.check === "grounded") k.add("ungrounded");
		else if (f.check === "max_sentences") k.add("too_long");
		else if (f.check === "voice" || f.check === "first_person") k.add("voice");
		else if (f.check.startsWith("widget") || f.check === "no_widget_text") k.add("wrong_args");
		else k.add("wording");
	}
	if (!s.reply && !s.calls.some((c) => c.name === "decline" || c.name === "about")) k.add("no_reply");
	return [...k];
}

/** Grades one report against its golden case. */
export async function gradeReport(r: AptitudeReport): Promise<Graded | null> {
	const id = r.name.split(":")[0]!.trim();
	const c = GOLDEN.find((x) => x.id === id);
	if (!c || c.turns.length !== 1 || !r.session_log_path || !existsSync(r.session_log_path)) return null;
	const s = readSession(r.session_log_path);
	const today = s.today;
	const d = evalData(today);
	// Replay the calls, in order, as the MCP server ran them.
	const tools = session(today, c.stub?.empty ?? [], d);
	const ran: Ran[] = [];
	const lines: TurnView["tools"] = [];
	for (const [i, call] of s.calls.entries()) {
		const a = await tools.call(call.name, call.input);
		if (a.ran) ran.push(a.ran);
		if (call.name === "decline" || call.name === "about") continue;
		// Graded as the capability call it ran: now and find as their source's.
		const u = REGISTRY.use(call.name, call.input, today);
		const parsed = u && "call" in u ? u.call : null;
		lines.push({ id: `c${i + 1}`, name: parsed?.name ?? call.name, args: {}, input: parsed?.input ?? null, state: a.isError ? "error" : "done" });
	}
	const widgets = ran.flatMap((x, i) =>
		x.widgets.map((w, j) => {
			const title = (w.data as { title?: unknown } | undefined)?.title;
			return { id: `w${i + 1}.${j + 1}`, kind: w.kind, text: w.text, data: w.data, ...(typeof title === "string" ? { title } : {}) };
		}),
	);
	const declined = s.calls.some((x) => x.name === "decline") && !lines.length;
	const helped = s.calls.some((x) => x.name === "about") && !lines.length && !declined;
	const used: Used = declined ? "decline" : helped ? "help" : "model";
	const view: TurnView = {
		events: [],
		text: used === "model" ? s.reply : "",
		headings: [],
		tools: lines,
		widgets,
		errors: [],
		notes: [],
		started: true,
		done: true,
	};
	const t = c.turns[0]!;
	const expect = merge(t.expect, t.data?.(d, view));
	const g = grade({ view, expect, ran, earlier: [], today, logged: used });
	const failed = g.checks.filter((x) => !x.ok && !x.skipped);
	const wanted = expect.used === undefined ? [] : [expect.used].flat();
	const expectedNames = Array.isArray(expect.tools) ? [...new Set(expect.tools.flat().map((m) => m.name))] : [];
	const apt = { passed: r.assertions.filter((a) => a.passed).length, total: r.assertions.length, failed: r.assertions.filter((a) => !a.passed).map((a) => a.id ?? a.description) };
	return {
		id,
		aptitude: apt,
		golden: { pass: failed.length === 0, used: g.used, failed },
		kinds: kindsOf(failed, s, wanted.length > 0 && wanted.every((u) => u === "decline"), expectedNames, lines.map((l) => l.name)),
		calls: s.calls.map((x) => `${x.name}${JSON.stringify(x.input)}`),
		reply: s.reply,
		...(s.model ? { model: s.model } : {}),
		...(s.seconds !== undefined ? { seconds: s.seconds } : {}),
		usage: s.usage,
	};
}

/** Every report under the paths: files, or *.json in directories. */
export function readReports(paths: string[]): AptitudeReport[] {
	const files = paths.flatMap((p) => (statSync(p).isDirectory() ? readdirSync(p).filter((f) => f.endsWith(".json") && f !== "summary.json").map((f) => join(p, f)) : [p]));
	return files.flatMap((f) => {
		try {
			const j = JSON.parse(readFileSync(f, "utf8")) as AptitudeReport | AptitudeReport[];
			return Array.isArray(j) ? j : [j];
		} catch {
			return [];
		}
	});
}

export function table(rows: Graded[]): string[] {
	const out = ["| case | aptitude | golden | failure kinds | failing checks | calls | words | s |", "|---|---|---|---|---|---|---|---|"];
	for (const r of [...rows].sort((a, b) => a.id.localeCompare(b.id))) {
		const checks = r.golden.failed.map((f) => `${f.check}: ${(f.detail ?? "").replace(/\|/g, "/").slice(0, 90)}`).join("; ");
		const calls = r.calls.map((c) => c.replace(/\|/g, "/").slice(0, 70)).join(", ");
		out.push(`| ${r.id} | ${r.aptitude.passed}/${r.aptitude.total} | ${r.golden.pass ? "PASS" : "FAIL"} | ${r.kinds.join(", ")} | ${checks} | ${calls} | ${r.reply ? words(r.reply) : ""} | ${r.seconds?.toFixed(1) ?? ""} |`);
	}
	return out;
}

/** A reply's length in words. */
const words = (t: string) => t.split(/\s+/).filter(Boolean).length;
const mean = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : undefined);

export function summarize(rows: Graded[]) {
	const n = rows.length;
	// Length over the replies the model wrote (not the shrug or help answer).
	const replies = rows.filter((r) => r.golden.used === "model" && r.reply).map((r) => r.reply);
	const kinds: Record<string, number> = {};
	for (const r of rows) for (const k of r.kinds) kinds[k] = (kinds[k] ?? 0) + 1;
	const secs = rows.flatMap((r) => (r.seconds !== undefined ? [r.seconds] : [])).sort((a, b) => a - b);
	return {
		cases: n,
		aptitudePass: rows.filter((r) => r.aptitude.passed === r.aptitude.total).length,
		goldenPass: rows.filter((r) => r.golden.pass).length,
		bothPass: rows.filter((r) => r.golden.pass && r.aptitude.passed === r.aptitude.total).length,
		kinds,
		medianSeconds: secs.length ? secs[Math.floor(secs.length / 2)] : undefined,
		replies: replies.length,
		meanWords: mean(replies.map(words)),
		meanChars: mean(replies.map((t) => t.length)),
		meanOutputTokens: mean(rows.flatMap((r) => (r.usage ? [r.usage.output] : []))),
		meanInputTokens: mean(rows.flatMap((r) => (r.usage ? [r.usage.input + r.usage.cacheRead + r.usage.cacheWrite] : []))),
		models: [...new Set(rows.map((r) => r.model).filter(Boolean))],
	};
}

if (import.meta.main) {
	const args = process.argv.slice(2);
	const i = args.indexOf("--out");
	const out = i >= 0 ? args.splice(i, 2)[1] : undefined;
	const rows = (await Promise.all(readReports(args).map(gradeReport))).filter((x): x is Graded => x !== null);
	for (const l of table(rows)) console.log(l);
	const sum = summarize(rows);
	console.log(`\n${JSON.stringify(sum)}`);
	if (out) writeFileSync(out, `${JSON.stringify({ summary: sum, rows }, null, 2)}\n`);
}
