// The /ask Worker's request handling, apart from its loader (src/index.ts,
// src/load.ts) so tests can hand it any data.
//
//   POST /ask  {"q": "and the week before?", "state": {…}}   a conversation
//   GET  /ask?q=how+far+have+you+biked                       one question
//   GET  /opening
//   GET  /budget   (with the BUDGET_READ_TOKEN)   {"spentUsd": 0.42, "capUsd": 2}
//
// Each answer is a stream of events (NDJSON), one object per line, as
// @whois/chat-protocol/events describes.
//
// A conversation is held by the page, signed here (core/transcript.ts):
// POST sends the `state` the last answer ended with, and an answer that
// continues it ends with a new `state` before `done`. A state that doesn't
// verify (forged, changed, expired, another version) starts the
// conversation over, with a note saying so; with no signing key (a deploy
// without CHAT_SIGNING_KEY) every question stands alone and no state goes
// out. GET stays single-turn, for older pages.
//
// The visitor leaving (the request's signal, or the response stream
// cancelled) stops the answer, and with it the model's stream.
//
// LIMITS on the model, each answered with a `limit` line and the
// suggestions (which still answer): the visitor's rate (ASK_LIMIT, by IP,
// never logged), the conversation's length (MAX_CONVERSATION_TURNS), and
// the day's budget (budget/gate.ts, the Budget Durable Object).
//
// LOGS are keyed by conversation, never by visitor: every line a turn logs
// (chat_data, chat_state, claude_usage, claude_reply, budget) carries the
// conversation's `cid` (random, signed into its state) and the `turn`
// (1 for the first). Never an IP, a user agent or the question.

import { ask, isSuggestion, opening, type AskOptions, type Load } from "./core/ask";
import { encodeEvent, MAX_QUESTION, type AskEvent } from "@whois/chat-protocol/events";
import type { DataService } from "./core/source";
import { importKey, newCid, randomKey, sign, verify } from "./core/transcript";
import type { Transcript, TranscriptTurn } from "@whois/chat-protocol/transcript";
import { anthropicStream, chooseModel, isLocalSite, type Log, type StreamMessage } from "./ai/claude";
import { claudeModel } from "./ai/converse";
import { budgeted, BUDGET_INSTANCE, type BudgetNamespace } from "./budget/gate";

/** The part of the Workers rate limit binding this file uses. */
export interface RateLimit {
	limit(o: { key: string }): Promise<{ success: boolean }>;
}

export interface Env {
	/** "true" turns on the model (Claude). Off by default (wrangler.jsonc). */
	AI_ENABLED?: string;
	/** Claude's key, a Worker secret: `wrangler secret put ANTHROPIC_API_KEY`. */
	ANTHROPIC_API_KEY?: string;
	/** Caps typed questions per visitor (wrangler.jsonc `ratelimits`). Missing
 *  in tests and `wrangler dev --env local`, where nothing is capped. */
	ASK_LIMIT?: RateLimit;
	SPOTIFY_SSE_URL?: string;
	/** The Data Worker (`tristantimblin-data`), a service binding
	 *  (wrangler.jsonc): its tools over RPC, for the RPC sources. Unbound,
	 *  those capabilities say they can't reach it. */
	DATA?: DataService;
	/** Where the site publishes the chat's datasets (/chat-data/<name>).
	 *  Empty: the Worker answers from its bundled copies. A local SITE_URL
	 *  (localhost, 127.0.0.1) also marks local dev, for the signing key. */
	SITE_URL?: string;
	/** Signs conversation transcripts, a Worker secret: `wrangler secret
	 *  put CHAT_SIGNING_KEY`. Unset in local dev: a random key per isolate.
	 *  Unset anywhere else: every question stands alone. */
	CHAT_SIGNING_KEY?: string;
	/** The daily budget's Durable Object (wrangler.jsonc). Without it the
	 *  model never runs: the budget fails closed. */
	BUDGET?: BudgetNamespace;
	/** The day's cap in USD, read by the Durable Object (budget/pricing.ts). */
	DAILY_BUDGET_USD?: string;
	/** Optional secret: GET /budget with `authorization: Bearer <it>` reads
	 *  today's spend. Unset, /budget is a 404. */
	BUDGET_READ_TOKEN?: string;
	/** Another model for the evals' comparison: "claude-haiku-5-5" (or the
	 *  default, "claude-sonnet-5-5"). Honoured only in local dev (a local
	 *  SITE_URL) or with ALLOW_CLAUDE_MODEL "true" (ai/claude.ts chooseModel). */
	CLAUDE_MODEL?: string;
	/** "true" lets CLAUDE_MODEL apply away from local dev. Unset in
	 *  wrangler.jsonc on purpose. */
	ALLOW_CLAUDE_MODEL?: string;
}

/** A loader made per request, so its log lines carry the conversation
 *  (src/index.ts). */
export interface LoadFor {
	forLog(log: Log): Load;
}

/** The longest POST body taken: a question and a transcript (24 KB at
 *  most, core/transcript.ts MAX_BYTES) with room for escaping. */
export const MAX_BODY = 64 * 1024;

/** What the visitor sees when their conversation couldn't be continued. */
export const FRESH_START = "(I lost track of our earlier conversation, so this starts a new one)";

const keys = new Map<string, Promise<CryptoKey>>();
let devKey: Promise<CryptoKey> | undefined;

/** The key that signs transcripts: CHAT_SIGNING_KEY's; in local dev without
 *  it, one made up for this isolate (logged once: conversations then don't
 *  survive a restart); otherwise none, and the chat is single-turn. */
export function signingKey(env: Env, log: (line: string) => void = console.log): Promise<CryptoKey> | null {
	if (env.CHAT_SIGNING_KEY) {
		let k = keys.get(env.CHAT_SIGNING_KEY);
		if (!k) keys.set(env.CHAT_SIGNING_KEY, (k = importKey(env.CHAT_SIGNING_KEY)));
		return k;
	}
	if (!isLocalSite(env.SITE_URL)) return null;
	if (!devKey) {
		log(JSON.stringify({ event: "chat_signing", key: "random", note: "CHAT_SIGNING_KEY isn't set: conversations won't survive a restart" }));
		devKey = randomKey();
	}
	return devKey;
}

/** Origins the terminal page runs on: the site, its Pages previews, local dev. */
export function allowedOrigin(origin: string | null): string | null {
	if (!origin) return null;
	try {
		const u = new URL(origin);
		if (u.protocol === "https:" && (u.hostname === "tristantimblin.dev" || u.hostname.endsWith(".tristantimblin.pages.dev")))
			return origin;
		if (u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1")) return origin;
	} catch {
		// not a URL
	}
	return null;
}

/** Streams the events as NDJSON. Each is checked as it's encoded; one that
 *  fails the check, or a core that throws, ends the answer with an error.
 *  `start` still comes first if the core broke before sending it. */
export function stream(events: AsyncGenerator<AskEvent>, cors: Record<string, string>, onCancel?: () => void): Response {
	const enc = new TextEncoder();
	let started = false;
	const body = new ReadableStream<Uint8Array>({
		async pull(ctrl) {
			try {
				const { done, value } = await events.next();
				if (done) return ctrl.close();
				ctrl.enqueue(enc.encode(encodeEvent(value)));
				started = true;
			} catch {
				if (!started) ctrl.enqueue(enc.encode(encodeEvent({ type: "start", v: 2, id: "m1" })));
				ctrl.enqueue(enc.encode(encodeEvent({ type: "error", text: "Something broke on my end." })));
				ctrl.enqueue(enc.encode(encodeEvent({ type: "done" })));
				ctrl.close();
				void events.return(undefined);
			}
		},
		cancel() {
			// The visitor went away: stop now (onCancel aborts the model's
			// stream, which a pending next() is waiting on), then let the
			// generator finish.
			onCancel?.();
			void events.return(undefined);
		},
	});
	return new Response(body, {
		headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store", ...cors },
	});
}

/** Makes Claude's streaming request from the key: the SDK's in the Worker,
 *  a fake in tests. */
export type Connect = (apiKey: string) => StreamMessage;

/** Claude answers typed questions when AI_ENABLED is "true" and its key is
 *  set. Otherwise there's no model: typed questions are told the AI isn't on,
 *  and suggestions still answer. */
export function options(env: Env, connect: Connect = anthropicStream, log: Log = console.log, onCost?: (micros: number) => void): AskOptions {
	if (env.AI_ENABLED !== "true" || !env.ANTHROPIC_API_KEY) return {};
	return { model: claudeModel(connect(env.ANTHROPIC_API_KEY), log, { model: chooseModel(env, log), ...(onCost ? { onCost } : {}) }) };
}

export const SLOW_DOWN = "You're asking faster than I can think. Give me a minute, or try one of the suggestions.";

/** Turns one signed conversation may have before typed questions stop
 *  reaching the model (suggestions still answer). `clear` starts anew. */
export const MAX_CONVERSATION_TURNS = 30;
export const TOO_LONG = "We've talked a while, and that's as long as one conversation goes. Type clear to start a new one, or try a suggestion.";

/** A log that adds the conversation and turn to every JSON line, after
 *  its `event`. */
export function tagged(log: Log, tag: { cid: string; turn: number }): Log {
	return (line) => {
		try {
			const o = JSON.parse(line) as Record<string, unknown>;
			log(JSON.stringify({ event: o.event, ...tag, ...o }));
		} catch {
			log(line);
		}
	};
}

/** Equal strings, compared in time that doesn't depend on where they differ. */
function same(a: string, b: string): boolean {
	const x = new TextEncoder().encode(a);
	const y = new TextEncoder().encode(b);
	let d = x.length ^ y.length;
	for (let i = 0; i < Math.max(x.length, y.length); i++) d |= (x[i] ?? 0) ^ (y[i] ?? 0);
	return d === 0;
}

/** GET /budget: today's spend and the cap, in USD, and nothing else, for
 *  whoever holds BUDGET_READ_TOKEN. Anyone else (or with no token set)
 *  gets the same 404 as any unknown path. */
async function budgetStatus(req: Request, env: Env): Promise<Response> {
	const token = env.BUDGET_READ_TOKEN;
	const given = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
	if (!token || !env.BUDGET || !same(given, token)) return new Response("Not found", { status: 404 });
	try {
		const s = await env.BUDGET.getByName(BUDGET_INSTANCE).status();
		return Response.json({ spentUsd: s.spentMicros / 1e6, capUsd: s.capMicros / 1e6 }, { headers: { "cache-control": "no-store" } });
	} catch {
		return new Response("Budget unreachable", { status: 503, headers: { "cache-control": "no-store" } });
	}
}

/** Typed questions (the ones that reach the model) are capped per visitor,
 *  keyed by IP, by the ASK_LIMIT binding: 10 a minute, set in wrangler.jsonc.
 *  Over the cap, the question gets SLOW_DOWN. Suggestions never count. */
async function limited(env: Env, req: Request, q: string): Promise<boolean> {
	if (!env.ASK_LIMIT || !q.trim() || isSuggestion(q)) return false;
	const key = req.headers.get("cf-connecting-ip") ?? "unknown";
	try {
		return !(await env.ASK_LIMIT.limit({ key })).success;
	} catch {
		return false;
	}
}

/** A POST body, read up to MAX_BODY bytes: its text, or "too big". */
async function readBody(req: Request): Promise<string | "too big"> {
	const declared = Number(req.headers.get("content-length"));
	if (Number.isFinite(declared) && declared > MAX_BODY) return "too big";
	if (!req.body) return "";
	const reader = req.body.getReader();
	const parts: Uint8Array[] = [];
	let size = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		size += value.byteLength;
		if (size > MAX_BODY) {
			void reader.cancel();
			return "too big";
		}
		parts.push(value);
	}
	const all = new Uint8Array(size);
	let at = 0;
	for (const p of parts) {
		all.set(p, at);
		at += p.byteLength;
	}
	return new TextDecoder().decode(all);
}

/** A POST /ask body: the question, and the state the last answer ended with. */
function parseBody(text: string): { q: string; state?: unknown } | null {
	try {
		const b = JSON.parse(text) as unknown;
		if (!b || typeof b !== "object" || Array.isArray(b)) return null;
		const { q, state } = b as { q?: unknown; state?: unknown };
		if (typeof q !== "string") return null;
		return { q, ...(state != null ? { state } : {}) };
	} catch {
		return null;
	}
}

/** What a request is answered with besides the request and env: where the
 *  data comes from, and, swapped in tests, the model's stream and the log.
 *  `waitUntil` is the runtime's, for the budget's settle. */
export interface Deps {
	load: Load | LoadFor;
	connect?: Connect;
	log?: Log;
	waitUntil?: (p: Promise<unknown>) => void;
}

export async function handle(req: Request, env: Env, { load, connect = anthropicStream, log = console.log, waitUntil }: Deps): Promise<Response> {
	const url = new URL(req.url);
	if (req.method === "GET" && url.pathname === "/budget") return budgetStatus(req, env);
	const origin = allowedOrigin(req.headers.get("origin"));
	const cors: Record<string, string> = origin
		? { "access-control-allow-origin": origin, vary: "origin", "access-control-allow-headers": "content-type" }
		: {};
	if (req.method === "OPTIONS")
		return new Response(null, { status: 204, headers: { ...cors, "access-control-allow-methods": "GET, POST", "access-control-max-age": "86400" } });
	const post = req.method === "POST" && url.pathname === "/ask";
	if (req.method !== "GET" && !post) return new Response("Method not allowed", { status: 405, headers: cors });
	if (url.pathname === "/opening") return stream(opening(), cors);
	if (url.pathname !== "/ask") return new Response("Not found", { status: 404, headers: cors });

	let q = url.searchParams.get("q") ?? "";
	let state: unknown;
	if (post) {
		const text = await readBody(req);
		if (text === "too big") return new Response(`Requests are capped at ${MAX_BODY} bytes`, { status: 413, headers: cors });
		const body = parseBody(text);
		if (!body) return new Response('Expected JSON: {"q": "...", "state"?: {...}}', { status: 400, headers: cors });
		({ q, state } = body);
	}
	if (q.length > MAX_QUESTION) return new Response(`Questions are capped at ${MAX_QUESTION} characters`, { status: 413, headers: cors });

	// The visitor leaving, by either road, stops the answer.
	const leave = new AbortController();
	const gone = () => leave.abort();
	if (req.signal?.aborted) gone();
	else req.signal?.addEventListener("abort", gone, { once: true });

	// A conversation: only by POST, and only with a key to sign it.
	const key = post ? signingKey(env, log) : null;
	// The conversation: its id and the turns before this one (a new one
	// unless a state verifies).
	let cid = newCid();
	let turns = 0;
	let history: Transcript = [];
	let refused: string | undefined;
	if (key && state !== undefined) {
		const v = await verify(await key, state);
		if (v.ok) ({ transcript: history, cid, turns } = v);
		else refused = v.reason;
	}
	const turnLog = tagged(log, { cid, turn: turns + 1 });
	// What the model spends this turn, for the budget's settle.
	let spent = 0;
	const opts: AskOptions = { ...options(env, connect, turnLog, (m) => (spent += m)), signal: leave.signal };
	if (key) {
		if (refused) {
			turnLog(JSON.stringify({ event: "chat_state", refused }));
			opts.note = FRESH_START;
		}
		opts.history = history;
		opts.onTurn = async (turn: TranscriptTurn | null) => {
			const next = turn ? [...history, turn] : history;
			return [{ type: "state", id: "x1", state: await sign(await key, next, Date.now(), { cid, turns: turns + (turn ? 1 : 0) }) }];
		};
	}
	// A long conversation, or over the rate: no model for this one (a
	// suggestion still answers). Otherwise the model sits behind the day's
	// budget.
	if (opts.model && key && turns >= MAX_CONVERSATION_TURNS) {
		delete opts.model;
		opts.limit = { reason: "turns", text: TOO_LONG };
	} else if (opts.model && (await limited(env, req, q))) {
		delete opts.model;
		opts.limit = { reason: "rate", text: SLOW_DOWN };
	}
	if (opts.model)
		opts.model = budgeted(opts.model, { budget: env.BUDGET, id: `${cid}:${turns + 1}:${newCid()}`, spent: () => spent, log: turnLog, waitUntil });
	const loader = typeof load === "function" ? load : load.forLog(turnLog);
	return stream(ask(q, loader, opts), cors, gone);
}
