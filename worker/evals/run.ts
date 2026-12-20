// The golden-set runner: asks a running /ask Worker each case's questions
// (POST /ask, each case in its own session: a later turn names the session
// the first one's answer ran in, which keeps the conversation), grades every
// answer with the deterministic checks (checks.ts) against figures worked
// out from the ride log at run time (data.ts), prints a table and writes a
// JSON report. It talks only to the Worker: whether that Worker calls
// Claude, and on which model, is the Worker's business (worker/evals/README.md).
//
//   bun worker/evals/run.ts --url http://127.0.0.1:8787 [--cases id,...]
//     [--model sonnet|haiku] [--repeat N] [--out report.json]
//     [--pace-ms 7000] [--max-requests 60] [--data <csv path or URL>]
//     [--worker-log <wrangler's log>] [--fail-threshold 0.1] [--timeout-ms 60000]
//   bun worker/evals/run.ts --regrade report.json [--out new.json] [--data …]
//
// --regrade grades a saved report's answers again with today's checks and
// golden set, asking nothing: no Worker, no spend. It grades each turn's
// recorded events, or, for a report saved before they were kept, events
// rebuilt from its words, tool lines, widget titles and logged verdict (a
// case with a live tool, now playing, can't be rebuilt: it keeps its grade).
//
// Before the first question it prints how many requests the run makes and
// what they'd cost, and refuses (exit 2) when that's over --max-requests.
// Exit 0 when the share of failed case runs is at most --fail-threshold
// and nothing broke; 1 otherwise; 2 for a bad command line or a refusal.

import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEvent, type AskEvent } from "@whois/chat-protocol/events";
import { NOT_ON } from "../src/core/ask";
import { REGISTRY } from "../src/capabilities";
import { FRESH_START } from "../src/handler";
import { TURN_ESTIMATE_MICROS } from "../src/budget/pricing";
import { grade, groundsFor, merge, observe, rerun, type CheckResult, type Expect, type GoldenCase, type TurnView, type Used } from "./checks";
import { makeData, readCsv, type Data } from "./data";
import { GOLDEN } from "./golden";
import { readLog, turnLog, type LogLine, type TurnLog } from "./logs";

/** The model label: which model the Worker was started on. The runner
 *  can't choose it (the Worker's CLAUDE_MODEL does); a Worker log, when
 *  given, confirms it. */
const MODEL_LABELS = { sonnet: "claude-sonnet-5-5", haiku: "claude-haiku-5-5" } as const;
type ModelLabel = keyof typeof MODEL_LABELS;

/** The models a label may be served by: Sonnet 5.5's refusal fallback
 *  (ai/claude.ts) answers for it now and then. */
const SERVED: Record<ModelLabel, string[]> = { sonnet: ["claude-sonnet-5-5", "claude-sonnet-5"], haiku: ["claude-haiku-5-5"] };

/** What one typed turn costs on average, in USD, for the estimate printed
 *  before a run. The ceiling uses the budget's per-turn reservation
 *  (budget/pricing.ts). */
const TURN_USD: Record<ModelLabel, number> = { sonnet: 0.01, haiku: 0.0005 };

export interface RunOptions {
	url: string;
	/** A saved report to grade again instead of asking a Worker. */
	regrade?: string;
	cases?: string[];
	model?: ModelLabel;
	repeat: number;
	out?: string;
	/** Between requests, to stay under the Worker's 10 a minute per IP. */
	paceMs: number;
	maxRequests: number;
	/** The ride log the Worker reads: a path or a URL. */
	data: string;
	/** wrangler dev's output, saved to a file: for cost and model. */
	workerLog?: string;
	/** The share of case runs that may fail before the run does. */
	failThreshold: number;
	timeoutMs: number;
	/** How long to wait before retrying a turn the rate limit refused. */
	rateWaitMs: number;
}

export const DEFAULTS = { repeat: 1, paceMs: 7000, maxRequests: 60, failThreshold: 0.1, timeoutMs: 60_000, rateWaitMs: 61_000 } as const;

export const DEFAULT_DATA = fileURLToPath(new URL("../../src/data/bike-stats.csv", import.meta.url));

export interface Io {
	fetch: typeof fetch;
	sleep: (ms: number) => Promise<void>;
	now: () => number;
	print: (line: string) => void;
	/** "YYYY-MM-DD", UTC: the Worker's today. */
	today: () => string;
}

const defaultIo: Io = {
	fetch: (...a) => fetch(...a),
	sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
	now: () => Date.now(),
	print: (line) => console.log(line),
	today: () => new Date().toISOString().slice(0, 10),
};

// THE COMMAND LINE ----------------------------------------------------------

export class Usage extends Error {}

function parseArgs(argv: string[]): RunOptions {
	const o: Partial<RunOptions> & { repeat: number } = { ...DEFAULTS, data: DEFAULT_DATA };
	const int = (flag: string, v: string | undefined, min: number) => {
		const n = Number(v);
		if (!Number.isInteger(n) || n < min) throw new Usage(`${flag} takes a whole number, ${min} or more`);
		return n;
	};
	for (let i = 0; i < argv.length; i++) {
		const flag = argv[i]!;
		const v = argv[i + 1];
		const take = () => {
			if (v === undefined || v.startsWith("--")) throw new Usage(`${flag} needs a value`);
			i++;
			return v;
		};
		switch (flag) {
			case "--url":
				o.url = take().replace(/\/+$/, "");
				break;
			case "--regrade":
				o.regrade = take();
				break;
			case "--cases":
				o.cases = take().split(",").map((s) => s.trim()).filter(Boolean);
				break;
			case "--model": {
				const m = take();
				if (!(m in MODEL_LABELS)) throw new Usage(`--model is ${Object.keys(MODEL_LABELS).join(" or ")}`);
				o.model = m as ModelLabel;
				break;
			}
			case "--repeat":
				o.repeat = int(flag, take(), 1);
				break;
			case "--out":
				o.out = take();
				break;
			case "--pace-ms":
				o.paceMs = int(flag, take(), 0);
				break;
			case "--max-requests":
				o.maxRequests = int(flag, take(), 1);
				break;
			case "--data":
				o.data = take();
				break;
			case "--worker-log":
				o.workerLog = take();
				break;
			case "--fail-threshold": {
				const n = Number(take());
				if (!(n >= 0 && n <= 1)) throw new Usage("--fail-threshold is a share, 0 to 1");
				o.failThreshold = n;
				break;
			}
			case "--timeout-ms":
				o.timeoutMs = int(flag, take(), 1);
				break;
			default:
				throw new Usage(`unknown option ${flag}`);
		}
	}
	if (o.regrade) {
		if (o.url) throw new Usage("--regrade asks nothing: leave out --url");
		o.url = "";
		return o as RunOptions;
	}
	if (!o.url) throw new Usage("--url is required: the Worker to ask, e.g. --url http://127.0.0.1:8787");
	if (!/^https?:\/\//.test(o.url)) throw new Usage("--url must be http(s)");
	return o as RunOptions;
}

/** The cases a run asks, in the golden set's order; unknown ids are an error. */
export function pick(ids: string[] | undefined, all: GoldenCase[] = GOLDEN): GoldenCase[] {
	if (!ids?.length) return all;
	const unknown = ids.filter((id) => !all.some((c) => c.id === id));
	if (unknown.length) throw new Usage(`unknown case ${unknown.join(", ")}`);
	return all.filter((c) => ids.includes(c.id));
}

/** Requests a run makes (one per turn, per repeat) and its estimated cost. */
export function plan(cases: GoldenCase[], repeat: number, model: ModelLabel = "sonnet") {
	const requests = cases.reduce((s, c) => s + c.turns.length, 0) * repeat;
	return { requests, usd: requests * TURN_USD[model], ceilingUsd: (requests * TURN_ESTIMATE_MICROS) / 1e6 };
}

// ASKING ----------------------------------------------------------------------

/** One answer as the Worker sent it. */
export interface Asked {
	events: AskEvent[];
	/** Lines that weren't protocol events. */
	malformed: number;
	/** Why there's no answer to grade (the request failed, a timeout). */
	infra?: string;
	latencyMs: number;
	/** Until the first words (a text event). */
	firstTextMs?: number;
	attempts: number;
	/** Where its lines are in the Worker's log: the `x-chat-log` header,
	 *  `<cid>/<turn>`. */
	logKey?: string;
}

/** POSTs one question (in the session so far) and reads the NDJSON. */
async function askOnce(io: Io, url: string, q: string, session: string | undefined, timeoutMs: number): Promise<Omit<Asked, "attempts">> {
	const t0 = io.now();
	const events: AskEvent[] = [];
	let malformed = 0;
	let firstTextMs: number | undefined;
	let logKey: string | undefined;
	const took = () => io.now() - t0;
	try {
		const res = await io.fetch(`${url}/ask`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(session === undefined ? { q } : { q, session }),
			signal: AbortSignal.timeout(timeoutMs),
		});
		if (!res.ok || !res.body) return { events, malformed, infra: `HTTP ${res.status}`, latencyMs: took() };
		logKey = res.headers.get("x-chat-log") ?? undefined;
		const reader = res.body.getReader();
		const dec = new TextDecoder();
		let buf = "";
		const line = (raw: string) => {
			if (!raw.trim()) return;
			let e: AskEvent | null = null;
			try {
				e = parseEvent(JSON.parse(raw));
			} catch {
				e = null;
			}
			if (!e) return void malformed++;
			if (e.type === "text" && firstTextMs === undefined) firstTextMs = took();
			events.push(e);
		};
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			buf += dec.decode(value, { stream: true });
			let nl: number;
			while ((nl = buf.indexOf("\n")) >= 0) {
				line(buf.slice(0, nl));
				buf = buf.slice(nl + 1);
			}
		}
		line(buf + dec.decode());
	} catch (e) {
		const name = (e as Error)?.name;
		return { events, malformed, infra: name === "TimeoutError" ? `timeout after ${timeoutMs} ms` : `request failed: ${(e as Error)?.message ?? e}`, latencyMs: took(), ...(firstTextMs !== undefined ? { firstTextMs } : {}) };
	}
	return { events, malformed, latencyMs: took(), ...(firstTextMs !== undefined ? { firstTextMs } : {}), ...(logKey ? { logKey } : {}) };
}

// THE REPORT ----------------------------------------------------------------

export type Status = "pass" | "fail" | "error";

interface TurnReport {
	q: string;
	status: Status;
	used?: Used;
	/** Why the turn couldn't be graded (status "error"). */
	error?: string;
	checks: CheckResult[];
	latencyMs: number;
	firstTextMs?: number;
	attempts: number;
	text: string;
	tools: { name: string; args: Record<string, unknown>; state: string }[];
	widgets: { kind: string; title?: string }[];
	limit?: string;
	log?: TurnLog;
	/** The answer's events as they came, for --regrade. */
	events?: AskEvent[];
}

interface CaseReport {
	id: string;
	about: string;
	rep: number;
	status: Status;
	turns: TurnReport[];
	latencyMs: number;
	costUsd?: number;
}

export interface Report {
	url: string;
	model?: ModelLabel;
	/** The models the Worker's log says answered, when it was read. */
	servedBy?: string[];
	startedAt: string;
	today: string;
	data: string;
	repeat: number;
	failThreshold: number;
	requests: number;
	estimateUsd: number;
	costUsd?: number;
	/** Why the run stopped early, if it did. */
	aborted?: string;
	summary: { runs: number; pass: number; fail: number; error: number; failRate: number; ok: boolean };
	cases: CaseReport[];
}

/** One turn as asked, before grading. */
interface Raw {
	q: string;
	asked: Asked;
	/** The session to send it in was missing though an earlier turn ran. */
	lostState?: string;
	/** Its Worker log, already read (--regrade). */
	log?: TurnLog;
}

/** Grades one case run's turns, in order, each against what the earlier
 *  ones left to ground in. */
async function gradeCase(c: GoldenCase, rep: number, raws: Raw[], d: Data, log: LogLine[] | null): Promise<CaseReport> {
	const earlier: string[] = [];
	const turns: TurnReport[] = [];
	for (const [i, r] of raws.entries()) {
		const spec = c.turns[i]!;
		const v: TurnView = observe(r.asked.events, d.today);
		if (r.asked.malformed) v.errors.push(`${r.asked.malformed} malformed NDJSON line${r.asked.malformed === 1 ? "" : "s"}`);
		const [cid, turn] = r.asked.logKey?.split("/") ?? [];
		const lg = r.log ?? (log && cid && turn ? (turnLog(log, cid, Number(turn)) ?? undefined) : undefined);
		const base = {
			q: r.q,
			latencyMs: r.asked.latencyMs,
			...(r.asked.firstTextMs !== undefined ? { firstTextMs: r.asked.firstTextMs } : {}),
			attempts: r.asked.attempts,
			text: v.text,
			tools: v.tools.map((t) => ({ name: t.name, args: t.input ?? t.args, state: t.state })),
			widgets: v.widgets.map((w) => ({ kind: w.kind, ...(w.title !== undefined ? { title: w.title } : {}) })),
			...(v.limit ? { limit: v.limit.reason } : {}),
			...(lg ? { log: lg } : {}),
			events: r.asked.events,
		};
		// Not the model's doing: no answer came back, the conversation was
		// lost on the way, or a limit refused it.
		const infra =
			r.asked.infra ??
			r.lostState ??
			(v.notes.includes(FRESH_START) ? "the Worker refused the session's state: this turn started a new conversation" : undefined) ??
			(v.limit ? `limit: ${v.limit.reason}` : undefined);
		if (infra && (r.asked.infra || !v.started)) {
			turns.push({ ...base, status: "error", error: infra, checks: [] });
			continue;
		}
		const ran = await rerun(v, d);
		let expect: Expect = spec.expect ?? {};
		let dataError: string | undefined;
		try {
			if (spec.data) expect = merge(expect, spec.data(d, v));
		} catch (e) {
			dataError = `the case's data expectations threw: ${(e as Error)?.message ?? e}`;
		}
		const g = grade({ view: v, expect, ran, earlier: [...earlier], today: d.today, ...(lg?.used ? { logged: lg.used } : {}) });
		earlier.push(...groundsFor(v, ran));
		const error = dataError ?? infra;
		const failed = g.checks.some((x) => !x.ok);
		turns.push({ ...base, used: g.used, checks: g.checks, status: error ? "error" : failed ? "fail" : "pass", ...(error ? { error } : {}) });
	}
	const status: Status = turns.some((t) => t.status === "error") ? "error" : turns.some((t) => t.status === "fail") ? "fail" : "pass";
	const costs = turns.map((t) => t.log?.costMicros).filter((n): n is number => typeof n === "number");
	return {
		id: c.id,
		about: c.about,
		rep,
		status,
		turns,
		latencyMs: turns.reduce((s, t) => s + t.latencyMs, 0),
		...(costs.length ? { costUsd: costs.reduce((s, n) => s + n, 0) / 1e6 } : {}),
	};
}

// THE RUN -------------------------------------------------------------------

export async function runEvals(o: RunOptions, io: Io = defaultIo, golden: GoldenCase[] = GOLDEN): Promise<{ report: Report | null; exitCode: number }> {
	const cases = pick(o.cases, golden);
	const p = plan(cases, o.repeat, o.model);
	io.print(
		`${cases.length} case${cases.length === 1 ? "" : "s"} x ${o.repeat}: ${p.requests} request${p.requests === 1 ? "" : "s"} to ${o.url}, ` +
			`about $${p.usd.toFixed(p.usd < 0.1 ? 4 : 2)} on ${o.model ?? "sonnet"} (at most $${p.ceilingUsd.toFixed(2)}, the budget's per-turn ceiling)` +
			`${o.paceMs ? `, ${Math.ceil((p.requests * o.paceMs) / 60_000)} min or more at ${o.paceMs} ms apart` : ""}.`,
	);
	if (p.requests > o.maxRequests) {
		io.print(`Refused: ${p.requests} requests is over --max-requests ${o.maxRequests}. Pick fewer with --cases, or raise --max-requests.`);
		return { report: null, exitCode: 2 };
	}

	const d = makeData(await readCsv(o.data, io.fetch), io.today());

	// A free request first: is the Worker there at all?
	try {
		// The preflight: answered without the model or the data.
		const res = await io.fetch(`${o.url}/ask`, { method: "OPTIONS", signal: AbortSignal.timeout(o.timeoutMs) });
		await res.text();
		if (!res.ok) throw new Error(`HTTP ${res.status}`);
	} catch (e) {
		io.print(`The Worker at ${o.url} didn't answer OPTIONS /ask (${(e as Error)?.message ?? e}). Is it running?`);
		return { report: null, exitCode: 1 };
	}

	const startedAt = new Date(io.now()).toISOString();
	let sent = 0;
	let aborted: string | undefined;
	const runs: { c: GoldenCase; rep: number; raws: Raw[] }[] = [];
	const pace = async () => {
		if (sent > 0 && o.paceMs) await io.sleep(o.paceMs);
	};

	outer: for (let rep = 1; rep <= o.repeat; rep++)
		for (const c of cases) {
			const raws: Raw[] = [];
			runs.push({ c, rep, raws });
			let session: string | undefined;
			for (const [i, turn] of c.turns.entries()) {
				const lostState = i > 0 && session === undefined ? "the previous answer named no session (is the SESSION binding set?), so this turn started a new conversation" : undefined;
				let asked: Asked | undefined;
				for (let attempt = 1; ; attempt++) {
					await pace();
					sent++;
					const a = await askOnce(io, o.url, turn.q, session, o.timeoutMs);
					asked = { ...a, attempts: attempt };
					const limit = a.events.find((e) => e.type === "limit");
					// The rate limit: wait it out once, if the request cap allows.
					if (limit?.type === "limit" && limit.reason === "rate" && attempt === 1 && sent < o.maxRequests) {
						io.print(`  ${c.id}: rate-limited; waiting ${Math.round(o.rateWaitMs / 1000)} s and asking again`);
						await io.sleep(o.rateWaitMs);
						continue;
					}
					break;
				}
				raws.push({ q: turn.q, asked, ...(lostState ? { lostState } : {}) });
				const v = observe(asked.events, d.today);
				if (v.limit?.reason === "budget") {
					aborted = "the Worker's daily budget is spent (or its Durable Object is unreachable)";
					break outer;
				}
				if (v.text === NOT_ON) {
					aborted = "the Worker's AI is off: start it with AI_ENABLED=true and ANTHROPIC_API_KEY (worker/evals/README.md)";
					break outer;
				}
				session = v.session ?? session;
			}
			io.print(`  ${c.id}${o.repeat > 1 ? ` #${rep}` : ""}: asked`);
		}

	// The budget's settle lands just after each answer: give the log a moment.
	if (o.workerLog) await io.sleep(1000);
	const log = o.workerLog ? readLog(o.workerLog) : null;
	const graded: CaseReport[] = [];
	for (const r of runs) graded.push(await gradeCase(r.c, r.rep, r.raws, d, log));

	const report = summarize(graded, {
		url: o.url,
		...(o.model ? { model: o.model } : {}),
		startedAt,
		today: d.today,
		data: o.data,
		repeat: o.repeat,
		failThreshold: o.failThreshold,
		requests: sent,
		estimateUsd: p.usd,
		...(aborted ? { aborted } : {}),
	}, !!log);
	return finish(report, o, io);
}

/** A report from its graded case runs: the counts, the cost and the models
 *  the log shows, and whether the run passes. */
function summarize(graded: CaseReport[], meta: Omit<Report, "summary" | "cases" | "servedBy" | "costUsd">, logged: boolean): Report {
	const pass = graded.filter((c) => c.status === "pass").length;
	const fail = graded.filter((c) => c.status === "fail").length;
	const error = graded.filter((c) => c.status === "error").length;
	const runsN = graded.length;
	const failRate = runsN ? (fail + error) / runsN : 1;
	const servedBy = logged ? [...new Set(graded.flatMap((c) => c.turns.flatMap((t) => t.log?.models ?? [])))] : undefined;
	const wrongModel = !!meta.model && !!servedBy?.some((m) => !SERVED[meta.model!].includes(m));
	const ok = !meta.aborted && !wrongModel && error === 0 && failRate <= meta.failThreshold;
	const costs = graded.map((c) => c.costUsd).filter((n): n is number => typeof n === "number");
	const { aborted, ...rest } = meta;
	return {
		...rest,
		...(servedBy ? { servedBy } : {}),
		...(costs.length ? { costUsd: costs.reduce((s, n) => s + n, 0) } : {}),
		...(aborted ? { aborted } : {}),
		summary: { runs: runsN, pass, fail, error, failRate, ok },
		cases: graded,
	};
}

/** Prints the table, writes the report, and the exit code. */
function finish(report: Report, o: Pick<RunOptions, "out">, io: Io): { report: Report; exitCode: number } {
	for (const line of table(report)) io.print(line);
	if (o.out) {
		writeFileSync(o.out, JSON.stringify(report, null, 2) + "\n");
		io.print(`Report: ${o.out}`);
	}
	return { report, exitCode: report.summary.ok ? 0 : 1 };
}

// REGRADING -------------------------------------------------------------------

/** A saved turn's events: as recorded, or (a report from before they were
 *  kept) rebuilt from what it kept: its tool lines, widget kinds and
 *  titles, words, limit, and the tree for the fixed help and decline
 *  answers. */
function savedEvents(t: TurnReport): AskEvent[] {
	if (t.events) return t.events;
	const ev: AskEvent[] = [{ type: "start", v: 2, id: "m1" }];
	if (t.used === "help" || t.used === "decline")
		ev.push({ type: "widget", id: "w0", kind: "topics", v: 1, status: "ready", data: t.used === "decline" ? { missing: {} } : {}, text: "" } as AskEvent);
	t.tools.forEach((x, i) => ev.push({ type: "tool", id: `c${i + 1}`, name: x.name, args: x.args, state: x.state } as AskEvent));
	t.widgets.forEach((w, i) => ev.push({ type: "widget", id: `w${i + 1}`, kind: w.kind, v: 1, status: "ready", data: w.title === undefined ? {} : { title: w.title }, text: "" } as AskEvent));
	if (t.text) ev.push({ type: "text", id: "t1", delta: t.text } as AskEvent);
	if (t.limit) ev.push({ type: "limit", reason: t.limit, text: "" } as AskEvent);
	if (t.status === "error" && t.error && !t.checks.length) return ev;
	ev.push({ type: "done" } as AskEvent);
	return ev;
}

/** Grades a saved report again, asking nothing (--regrade). Cases the
 *  golden set no longer has are dropped, with a line saying so. */
export async function regrade(o: Pick<RunOptions, "regrade" | "out" | "failThreshold"> & { data?: string }, io: Io = defaultIo, golden: GoldenCase[] = GOLDEN) {
	const saved = JSON.parse(readFileSync(o.regrade!, "utf8")) as Report;
	const data = o.data && o.data !== DEFAULT_DATA ? o.data : saved.data;
	const d = makeData(await readCsv(data, io.fetch), saved.today);
	const graded: CaseReport[] = [];
	for (const c of saved.cases) {
		const gc = golden.find((g) => g.id === c.id);
		if (!gc) {
			io.print(`  ${c.id}: no longer in the golden set, dropped`);
			continue;
		}
		// A turn on a live source (now playing) kept no widget data before
		// events were saved, and can't be re-run: its saved grade stands.
		const live = c.turns.some((t) => !t.events && t.tools.some((x) => !REGISTRY.get(x.name)?.sources.every((src) => src.kind === "dataset")));
		if (live) {
			io.print(`  ${c.id}: a live tool's answer saved without its events, kept as graded (${c.status})`);
			graded.push(c);
			continue;
		}
		const raws: Raw[] = c.turns.map((t) => ({
			q: t.q,
			asked: {
				events: savedEvents(t),
				malformed: 0,
				latencyMs: t.latencyMs,
				...(t.firstTextMs !== undefined ? { firstTextMs: t.firstTextMs } : {}),
				attempts: t.attempts,
				...(t.status === "error" && t.error && !t.checks.length ? { infra: t.error } : {}),
			},
			...(t.log ? { log: t.log } : {}),
		}));
		graded.push(await gradeCase(gc, c.rep, raws, d, null));
	}
	io.print(`Regraded ${o.regrade} (asked ${saved.startedAt}, today ${saved.today}): was ${saved.summary.pass}/${saved.summary.runs} passed.`);
	const { summary: _, cases: __, servedBy: ___, costUsd: ____, ...meta } = saved;
	const report = summarize(graded, { ...meta, data, failThreshold: o.failThreshold }, !!saved.servedBy);
	return finish(report, o, io);
}

// THE TABLE ---------------------------------------------------------------------

const pad = (s: string, n: number) => (s.length >= n ? s : s + " ".repeat(n - s.length));
const clip = (s: string, n: number) => (s.length <= n ? s : s.slice(0, n - 1) + "…");

/** Why a case run didn't pass: its failing checks, or its error. */
export function failing(c: CaseReport): string {
	return c.turns
		.flatMap((t, i) => {
			const at = c.turns.length > 1 ? `t${i + 1} ` : "";
			if (t.status === "error") return [`${at}error: ${t.error}`];
			return t.checks.filter((x) => !x.ok).map((x) => `${at}${x.check}${x.detail ? `: ${x.detail}` : ""}`);
		})
		.join("; ");
}

export function table(r: Report): string[] {
	const rows = r.cases.map((c) => [
		`${c.id}${r.repeat > 1 ? ` #${c.rep}` : ""}`,
		c.status.toUpperCase(),
		`${(c.latencyMs / 1000).toFixed(1)}s`,
		c.costUsd !== undefined ? `$${c.costUsd.toFixed(4)}` : "-",
		clip(failing(c), 160),
	]);
	const head = ["case", "result", "latency", "cost", "failing checks"];
	const w = head.map((h, i) => Math.max(h.length, ...rows.map((row) => row[i]!.length)));
	const fmt = (row: string[]) => row.map((x, i) => (i === row.length - 1 ? x : pad(x, w[i]!))).join("  ").trimEnd();
	const s = r.summary;
	const out = ["", fmt(head), fmt(w.map((n) => "-".repeat(n))), ...rows.map(fmt), ""];
	out.push(
		`${s.pass}/${s.runs} passed, ${s.fail} failed, ${s.error} errored (fail rate ${(s.failRate * 100).toFixed(0)}%, threshold ${(r.failThreshold * 100).toFixed(0)}%): ${s.ok ? "OK" : "FAILED"}`,
	);
	out.push(
		r.costUsd !== undefined
			? `Cost from the Worker's log: $${r.costUsd.toFixed(4)} over ${r.requests} requests (estimated $${r.estimateUsd.toFixed(4)}).`
			: `Cost: about $${r.estimateUsd.toFixed(4)} estimated (pass --worker-log to read the real cost).`,
	);
	if (r.model && r.servedBy?.length) {
		const other = r.servedBy.filter((m) => !SERVED[r.model!].includes(m));
		out.push(
			other.length
				? `Model: labelled ${r.model}, but the log shows ${r.servedBy.join(", ")}: the run fails (start the Worker on the model you label it with).`
				: `Model: ${r.servedBy.join(", ")}, as labelled.`,
		);
	} else if (r.model) out.push(`Model: labelled ${r.model} (not checked: no --worker-log).`);
	if (r.aborted) out.push(`Stopped early: ${r.aborted}.`);
	return out;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	try {
		const o = parseArgs(process.argv.slice(2));
		const { exitCode } = o.regrade ? await regrade(o) : await runEvals(o);
		process.exit(exitCode);
	} catch (e) {
		if (e instanceof Usage) {
			console.error(`${e.message}\n\nusage: bun worker/evals/run.ts --url http://127.0.0.1:8787 [--cases id,...] [--model sonnet|haiku] [--repeat N] [--out report.json] [--pace-ms 7000] [--max-requests 60] [--data path|url] [--worker-log file] [--fail-threshold 0.1] [--timeout-ms 60000]\n       bun worker/evals/run.ts --regrade report.json [--out new.json] [--data path|url] [--fail-threshold 0.1]`);
			process.exit(2);
		}
		throw e;
	}
}
