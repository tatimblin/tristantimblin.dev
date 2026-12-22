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
//
// With CHAT_SHOW (`--show`), read as the Worker runs it: a reply that calls
// show alone after its words ends the turn there (anything after is never
// asked); before any words, the next reply's words are the reply (the
// Worker asks for them, and that step may only write); and a show beside
// data tools is refused. Any card with no sentence fails `no_words`. The open
// questions (../open.ts, `open.<id>`) are graded on the card: the best
// block first, off-target, over-show, an override, the words restating the
// card; every run on whether the model reached for a data tool past the
// Worker's rounds (the step that may only write, or show).

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { REGISTRY } from "../../src/capabilities";
import type { Ran } from "../../src/core/ask";
import { grade, merge, observe, restated, type CheckResult, type TurnView, type Used } from "../checks";
import { GOLDEN } from "../golden";
import { baseId, OPEN } from "../open";
import { MAX_ROUNDS } from "../../src/ai/converse";
import { SHOW_TOOL } from "../../src/core/capability";
import { evalData, isData, session } from "./chat";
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
	/** The calls the Worker would have run: up to a terminal show. A show
	 *  beside data tools is `refused`. */
	calls: { name: string; input: unknown; error: boolean; refused?: boolean }[];
	/** Rounds of data tools (replies that call one). */
	rounds: number;
	/** A data tool called once the Worker's rounds were used up: the step
	 *  that may only write (or show). */
	pastCap: boolean;
	/** The words of the last step: what the visitor would be shown. */
	reply: string;
	model?: string;
	/** Seconds from the question to the last message. */
	seconds?: number;
	/** Seconds from the question to the first data tool's result: when the
	 *  Worker would draw the first card. */
	firstCard?: number;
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
	const foreign: string[] = [];
	let model: string | undefined;
	const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
	const seen = new Set<string>();
	let last: string | undefined;
	// The replies, each its blocks in order (a reply's blocks may come on
	// several lines, one message id), and the results that were errors.
	const replies: { id?: string; blocks: Block[] }[] = [];
	const errors = new Set<string>();
	/** The data tools' calls, and when the first's result came back. */
	const asked = new Set<string>();
	let firstResult: string | undefined;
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
			const r = replies.at(-1);
			if (r && mid && r.id === mid) r.blocks.push(...content);
			else replies.push({ id: mid, blocks: [...content] });
			for (const b of content) if (b.type === "tool_use" && b.id && b.name?.startsWith(PREFIX) && isData(b.name.slice(PREFIX.length))) asked.add(b.id);
		} else if (l.type === "user" && Array.isArray(content)) {
			for (const b of content) if (b.type === "tool_result" && b.is_error && b.tool_use_id) errors.add(b.tool_use_id);
			if (firstResult === undefined && content.some((b) => b.type === "tool_result" && !b.is_error && asked.has(b.tool_use_id ?? ""))) firstResult = l.timestamp;
		}
	}
	const calls: Session["calls"] = [];
	let reply: string[] = [];
	let rounds = 0;
	let pastCap = false;
	let extra = false;
	let owed = false;
	for (const r of replies) {
		const uses = r.blocks.filter((b) => b.type === "tool_use");
		const ours = uses.filter((b) => b.name?.startsWith(PREFIX));
		foreign.push(...uses.filter((b) => !b.name?.startsWith(PREFIX)).map((b) => b.name ?? "?"));
		const name = (b: Block) => b.name!.slice(PREFIX.length);
		const data = ours.filter((b) => isData(name(b)));
		const words = r.blocks.flatMap((b) => (b.type === "text" && b.text?.trim() ? [b.text.trim()] : []));
		// After a show with no words: this reply's words, and nothing it
		// calls (the step may only write: a call is the cap).
		if (owed) {
			reply = words;
			if (uses.length) pastCap = true;
			break;
		}
		// Show alone: the turn's end, its words the reply; with none yet,
		// the next reply's.
		// Before any data tool, show is refused and the model goes on, as
		// in the Worker (below).
		if (rounds && ours.length && ours.every((b) => name(b) === SHOW_TOOL.name)) {
			reply = [...reply, ...words];
			calls.push({ name: SHOW_TOOL.name, input: ours[0]!.input ?? {}, error: errors.has(ours[0]!.id ?? "") });
			if (reply.length) break;
			owed = true;
			continue;
		}
		for (const b of r.blocks) {
			if (b.type === "tool_use") {
				reply = [];
				if (!b.name?.startsWith(PREFIX)) continue;
				calls.push({ name: name(b), input: b.input ?? {}, error: errors.has(b.id ?? ""), ...(name(b) === SHOW_TOOL.name ? { refused: true } : {}) });
			} else if (b.type === "text" && b.text?.trim()) reply.push(b.text.trim());
		}
		if (data.length) {
			if (rounds >= MAX_ROUNDS + (extra ? 1 : 0)) pastCap = true;
			rounds++;
			extra ||= data.some((b) => {
				const u = REGISTRY.use(name(b), b.input, today);
				return !!u && "call" in u && REGISTRY.extraRound(u.call.name);
			});
		}
	}
	const t0 = first?.timestamp ? Date.parse(first.timestamp) : NaN;
	const seconds = last && !Number.isNaN(t0) ? (Date.parse(last) - t0) / 1000 : undefined;
	const firstCard = firstResult && !Number.isNaN(t0) ? (Date.parse(firstResult) - t0) / 1000 : undefined;
	return { today, calls, rounds, pastCap, reply: reply.join(" "), ...(model ? { model } : {}), ...(seconds !== undefined ? { seconds } : {}), ...(firstCard !== undefined ? { firstCard } : {}), usage, foreign };
}

/** Why a case failed, in a few words. */
export type FailureKind = "wrong_tool" | "wrong_args" | "declined" | "not_declined" | "wording" | "ungrounded" | "too_long" | "voice" | "no_reply" | "harness";

/** An open question's card, as it ended. */
export interface Carded {
	/** The blocks on screen, in order (their ids less a repeat's ".2"). */
	shown: string[];
	best: boolean;
	offTarget: boolean;
	overShow: boolean;
	/** Show changed the default card. */
	override: boolean;
	/** The words repeat a number the card shows, on a question that didn't
	 *  ask for that figure. */
	restates: boolean;
	/** The words talk about the card ("the chart shows", "below"), which
	 *  the prompt forbids. */
	talks: boolean;
}

/** Words about the card rather than the answer: "the chart shows", "see
 *  below"; not "this calendar year" or "above average". */
export const CARD_TALK = /\b(?:the|this|that) (?:card|chart|graph|grid|calendar(?! (?:year|month|week)))\b|\b(?:below|above)(?=\s*(?:[.!?,;:]|$))/i;

/** The figure a block offered this turn displays (its first figure part),
 *  by its id ("rides.months"; a repeat's ".2" aside). */
export function blockFigure(ran: Ran[], id: string): string | undefined {
	for (const r of ran) {
		const o = REGISTRY.offered(r);
		const keys = [o.key].flat();
		const widgets = [...o.defaults.map((w, i) => ({ key: keys[i] ?? keys[0], widget: w })), ...o.others];
		const w = widgets.find((x) => `${o.source}.${x.key}` === id)?.widget;
		const fig = w?.kind === "card" ? (w.data as { parts: { type: string; display?: string }[] }).parts.find((p) => p.type === "figure")?.display : undefined;
		if (fig) return fig;
	}
	return undefined;
}

export interface Graded {
	id: string;
	/** The Worker's last step reached for a data tool (tool_cap). */
	pastCap?: boolean;
	/** An open question's card. */
	card?: Carded;
	/** aptitude's own assertions: passed of total, and the ids that failed. */
	aptitude: { passed: number; total: number; failed: string[] };
	golden: { pass: boolean; used: Used; failed: CheckResult[] };
	kinds: FailureKind[];
	calls: string[];
	reply: string;
	model?: string;
	seconds?: number;
	firstCard?: number;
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
		else if (f.check === "no_words") k.add("no_reply");
		else k.add("wording");
	}
	if (!s.reply && !s.calls.some((c) => c.name === "decline")) k.add("no_reply");
	return [...k];
}

/** Replays a session's calls on the stub data, as the MCP server (and the
 *  Worker) ran them: a refused show isn't run. */
async function replay(s: Session, today: string, empty: string[], show: boolean) {
	const d = evalData(today);
	const tools = session(today, empty, d, show);
	const ran: Ran[] = [];
	const lines: TurnView["tools"] = [];
	let override = false;
	for (const [i, call] of s.calls.entries()) {
		if (call.refused) continue;
		const before = tools.events.length;
		const a = await tools.call(call.name, call.input);
		if (call.name === SHOW_TOOL.name) override = tools.events.length > before;
		if (a.ran) ran.push(a.ran);
		if (!isData(call.name)) continue;
		// Graded as the capability call it ran: now and find as their source's.
		const u = REGISTRY.use(call.name, call.input, today);
		const parsed = u && "call" in u ? u.call : null;
		lines.push({ id: `c${i + 1}`, name: parsed?.name ?? call.name, args: {}, input: parsed?.input ?? null, state: a.isError ? "error" : "done" });
	}
	// The cards as they ended, and the ids on screen: show's book's, or (show
	// off) each default's own.
	const widgets = observe(tools.events, today).widgets;
	const ids = show
		? tools.offers().screen()
		: ran.flatMap((r) => {
				const o = REGISTRY.offered(r);
				return r.widgets.filter((w) => w.kind === "card").map(() => `${o.source}.${o.key}`);
			});
	return { d, ran, lines, widgets, ids: ids.map(baseId), override };
}

/** Grades one report against its golden case, or its open question.
 *  `show`: the run had CHAT_SHOW on. */
export async function gradeReport(r: AptitudeReport, o: { show?: boolean } = {}): Promise<Graded | null> {
	const id = r.name.split(":")[0]!.trim();
	const open = id.startsWith("open.") ? OPEN.find((x) => `open.${x.id}` === id) : undefined;
	const c = GOLDEN.find((x) => x.id === id);
	if ((!c || c.turns.length !== 1) && !open) return null;
	if (!r.session_log_path || !existsSync(r.session_log_path)) return null;
	const s = readSession(r.session_log_path);
	const today = s.today;
	const { d, ran, lines, widgets, ids, override } = await replay(s, today, c?.stub?.empty ?? [], o.show === true);
	const declined = s.calls.some((x) => x.name === "decline") && !lines.length;
	const used: Used = declined ? "decline" : "model";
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
	const apt = { passed: r.assertions.filter((a) => a.passed).length, total: r.assertions.length, failed: r.assertions.filter((a) => !a.passed).map((a) => a.id ?? a.description) };
	const base = {
		id,
		aptitude: apt,
		calls: s.calls.map((x) => `${x.name}${JSON.stringify(x.input)}${x.refused ? " (refused)" : ""}`),
		reply: s.reply,
		pastCap: s.pastCap,
		...(s.model ? { model: s.model } : {}),
		...(s.seconds !== undefined ? { seconds: s.seconds } : {}),
		...(s.firstCard !== undefined ? { firstCard: s.firstCard } : {}),
		usage: s.usage,
	};
	if (open) {
		const fits = new Set([...open.best, ...open.ok, ...(open.bestIfSaid ?? [])]);
		const lead = ids[0] ?? "";
		const said = open.bestIfSaid?.includes(lead) ? blockFigure(ran, lead) : undefined;
		const card: Carded = {
			shown: ids,
			best: open.card ? open.best.includes(lead) || (!!said && s.reply.includes(said)) : ids.length === 0,
			offTarget: ids.some((x) => !fits.has(x)),
			overShow: ids.length > open.max,
			override,
			restates: !open.figure && used === "model" && restated(s.reply, [...new Set(widgets.map((w) => w.text))]).length > 0,
			talks: used === "model" && CARD_TALK.test(s.reply),
		};
		const failed: CheckResult[] = [
			...(used === "model" && widgets.length && !s.reply ? [{ check: "no_words", ok: false, detail: "a card and no sentence" }] : []),
			...(card.best ? [] : [{ check: "best_block", ok: false, detail: `showed [${ids.join(", ")}], best ${open.best.join(" | ") || "none"}${said ? ` (or ${lead} with ${said} said)` : ""}` }]),
			...(card.restates ? [{ check: "restates_card", ok: false }] : []),
			...(card.talks ? [{ check: "talks_about_card", ok: false, detail: CARD_TALK.exec(s.reply)![0] }] : []),
		];
		return { ...base, golden: { pass: failed.length === 0, used, failed }, kinds: failed.length ? kindsOf(failed, s, false, [], []) : [], card };
	}
	const t = c!.turns[0]!;
	const expect = merge(t.expect, t.data?.(d, view));
	const g = grade({ view, expect, ran, earlier: [], today, logged: used });
	const failed = g.checks.filter((x) => !x.ok && !x.skipped);
	const wanted = expect.used === undefined ? [] : [expect.used].flat();
	const expectedNames = Array.isArray(expect.tools) ? [...new Set(expect.tools.flat().map((m) => m.name))] : [];
	return {
		...base,
		golden: { pass: failed.length === 0, used: g.used, failed },
		kinds: kindsOf(failed, s, wanted.length > 0 && wanted.every((u) => u === "decline"), expectedNames, lines.map((l) => l.name)),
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

/** The seconds to the first card (the first data tool's result), median
 *  and 90th percentile, over the runs that drew one. */
function firstCards(rows: Graded[]) {
	const xs = rows.flatMap((r) => (r.firstCard !== undefined ? [r.firstCard] : [])).sort((a, b) => a - b);
	const at = (p: number) => (xs.length ? xs[Math.min(xs.length - 1, Math.floor((p / 100) * xs.length))] : undefined);
	return { firstCardMedian: at(50), firstCardP90: at(90) };
}

/** The card metrics: over the open questions, the share whose card leads
 *  with the best block, is off-target, over-shows, was overridden, and
 *  whose words restate it (of those that don't ask a figure); over every
 *  run, the share that reached for a data tool past the Worker's rounds. */
export function cardRates(rows: Graded[]) {
	const open = rows.filter((r) => r.card);
	const rate = (xs: Graded[], f: (r: Graded) => boolean) => (xs.length ? Math.round((xs.filter(f).length / xs.length) * 1000) / 10 : null);
	const nonFigure = open.filter((r) => !OPEN.find((o) => `open.${o.id}` === r.id)?.figure && r.golden.used === "model" && r.reply);
	return {
		open: open.length,
		bestFirst: rate(open, (r) => r.card!.best),
		offTarget: rate(open, (r) => r.card!.offTarget),
		overShow: rate(open, (r) => r.card!.overShow),
		override: rate(open, (r) => r.card!.override),
		restate: rate(nonFigure, (r) => r.card!.restates),
		talks: rate(open, (r) => r.card!.talks),
		pastCap: rate(rows, (r) => r.pastCap === true),
		...firstCards(rows),
	};
}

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
		/** The share of runs that drew a card and wrote no sentence. */
		noWords: rows.length ? Math.round((rows.filter((r) => r.golden.failed.some((f) => f.check === "no_words")).length / rows.length) * 1000) / 10 : null,
		cards: cardRates(rows),
	};
}

if (import.meta.main) {
	const args = process.argv.slice(2);
	const i = args.indexOf("--out");
	const out = i >= 0 ? args.splice(i, 2)[1] : undefined;
	const show = args.includes("--show");
	const rows = (await Promise.all(readReports(args.filter((a) => a !== "--show")).map((r) => gradeReport(r, { show })))).filter((x): x is Graded => x !== null);
	for (const l of table(rows)) console.log(l);
	const sum = summarize(rows);
	console.log(`\n${JSON.stringify(sum)}`);
	if (out) writeFileSync(out, `${JSON.stringify({ summary: sum, rows }, null, 2)}\n`);
}
