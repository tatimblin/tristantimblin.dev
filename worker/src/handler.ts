// The /ask Worker's request handling, apart from its loader (src/index.ts,
// src/load.ts) so tests can hand it any data.
//
//   POST /ask  {"q": "and the week before?", "state": {…}, "session"?: "<id>"}   a conversation
//   GET  /session/<id>        {"type": "view", "view": {"theme": {…}}, "expiresAt": …}, or 404
//   PUT  /session/<id>/theme  {"name", "paper", "ink", "accent", "prompt"}: the theme card's edit, answered with the view
//   GET  /session/<id>/live   a WebSocket: that view now, then after every change
//   POST /a2a                 an agent, over A2A (a2a.ts)
//   GET  /.well-known/agent-card.json   the agent card (agent-card.ts)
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
// out.
//
// A SESSION (session/, @whois/chat-protocol/session) is what a
// conversation shares with whoever holds its link: the page's view (its
// theme), changed by tools with an `effect`. POST /ask may name one; a
// tool that changes something opens it (a new one if none was named), and
// the answer ends with a `session` event naming it. An agent's A2A
// contextId is its session's id. Each expires a day after its last change.
// The theme card edits the theme in place with PUT /session/<id>/theme,
// down the same road set_theme takes (capabilities/theme.ts commitTheme).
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

import { ask, type AskOptions, type Load } from "./core/ask";
import { REGISTRY } from "./capabilities";
import { encodeEvent, MAX_QUESTION, type AskEvent } from "@whois/chat-protocol/events";
import type { DataService } from "./core/source";
import { importKey, newCid, randomKey, sign, verify } from "./core/transcript";
import type { Transcript, TranscriptTurn } from "@whois/chat-protocol/transcript";
import { anthropicStream, chooseModel, isLocalSite, type Log, type StreamMessage } from "./ai/claude";
import { claudeModel } from "./ai/converse";
import { budgeted, BUDGET_INSTANCE, type BudgetNamespace } from "./budget/gate";
import { sessionFor, type SessionNamespace } from "./session/port";
import type { StoredMoment } from "./live/core";
import { parseSessionId } from "@whois/chat-protocol/session";
import { a2a, CORS as OPEN_CORS } from "./a2a";
import { agentCard } from "./agent-card";
import { MAX_BODY, readBody } from "./body";
import { Theme } from "@whois/chat-protocol/theme";
import { commitTheme } from "./capabilities/theme";

export { MAX_BODY } from "./body";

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
	/** The Data Worker (`tristantimblin-data`), a service binding
	 *  (wrangler.jsonc): its tools over RPC, for the RPC sources. Unbound,
	 *  those capabilities say they can't reach it. */
	DATA?: DataService;
	/** Where the site publishes the chat's datasets (/chat-data/<name>).
	 *  Empty: those capabilities say they can't reach them. A local SITE_URL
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
	/** The sessions' Durable Object (wrangler.jsonc). Without it there are
	 *  no sessions: a tool that changes something changes only the page
	 *  that asked, and an agent's turns stand alone. */
	SESSION?: SessionNamespace;
	/** The site's moments' Durable Object (live/do.ts, wrangler.jsonc).
	 *  Without it /live is a 404 and nothing is posted unasked but music. */
	LIVE?: { getByName(name: string): { put(m: StoredMoment): Promise<void>; fetch(req: Request): Promise<Response> } };
}

/** A loader made per request, so its log lines carry the conversation
 *  (src/index.ts). */
interface LoadFor {
	forLog(log: Log): Load;
}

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
async function limited(env: Env, req: Request, q: string, log: Log): Promise<boolean> {
	if (!env.ASK_LIMIT || !q.trim() || REGISTRY.isSuggestion(q)) return false;
	const key = req.headers.get("cf-connecting-ip") ?? "unknown";
	try {
		return !(await env.ASK_LIMIT.limit({ key })).success;
	} catch {
		// Fails open (the budget is the hard cap), but leaves a trace: no IP.
		log(JSON.stringify({ event: "rate_limit", error: "unreachable" }));
		return false;
	}
}

/** A POST /ask body: the question, the state the last answer ended with,
 *  and the session it runs in. Anything else is ignored, as the `step` a
 *  page from before the emoji steps were removed may still send. */
function parseBody(text: string): { q: string; state?: unknown; session?: unknown } | null {
	try {
		const b = JSON.parse(text) as unknown;
		if (!b || typeof b !== "object" || Array.isArray(b)) return null;
		const { q, state, session } = b as { q?: unknown; state?: unknown; session?: unknown };
		if (typeof q !== "string") return null;
		return { q, ...(state != null ? { state } : {}), ...(session != null ? { session } : {}) };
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

export async function handle(req: Request, env: Env, deps: Deps): Promise<Response> {
	const url = new URL(req.url);
	if (req.method === "GET" && url.pathname === "/budget") return budgetStatus(req, env);
	if (req.method === "GET" && url.pathname === "/.well-known/agent-card.json")
		return new Response(cardFor(url.origin, env.SITE_URL), { headers: { ...OPEN_CORS, "content-type": "application/json", "cache-control": "public, max-age=3600" } });
	if (url.pathname === "/a2a") return a2a(req, env, (asked) => converse(req, env, deps, asked));
	const origin = allowedOrigin(req.headers.get("origin"));
	const cors: Record<string, string> = origin
		? { "access-control-allow-origin": origin, vary: "origin", "access-control-allow-headers": "content-type" }
		: {};
	if (req.method === "OPTIONS")
		return new Response(null, { status: 204, headers: { ...cors, "access-control-allow-methods": "GET, POST, PUT", "access-control-max-age": "86400" } });
	// The site's moments, live: a WebSocket for a page on an allowed origin.
	if (url.pathname === "/live") {
		if (req.method !== "GET" || !env.LIVE) return new Response("Not found", { status: 404, headers: cors });
		if (!origin) return new Response("Forbidden", { status: 403 });
		return env.LIVE.getByName("site").fetch(req).catch(() => new Response("Live unreachable", { status: 503 }));
	}
	const sess = /^\/session\/([^/]+)(\/live|\/theme)?$/.exec(url.pathname);
	if (sess) return sess[2] === "/theme" ? editTheme(req, env, sess[1]!, cors) : session(req, env, sess[1]!, !!sess[2], origin, cors);
	if (url.pathname !== "/ask") return new Response("Not found", { status: 404, headers: cors });
	if (req.method !== "POST") return new Response("Method not allowed", { status: 405, headers: cors });

	const text = await readBody(req);
	if (text === "too big") return new Response(`Requests are capped at ${MAX_BODY} bytes`, { status: 413, headers: cors });
	const body = parseBody(text);
	if (!body) return new Response('Expected JSON: {"q": "...", "state"?: {...}, "session"?: "..."}', { status: 400, headers: cors });
	if (body.q.length > MAX_QUESTION) return new Response(`Questions are capped at ${MAX_QUESTION} characters`, { status: 413, headers: cors });

	// The visitor leaving, by either road, stops the answer.
	const leave = new AbortController();
	const gone = () => leave.abort();
	if (req.signal?.aborted) gone();
	else req.signal?.addEventListener("abort", gone, { once: true });
	return stream(await converse(req, env, deps, { ...body, signal: leave.signal }), cors, gone);
}

/** The agent card's JSON, built once per origin and site. */
const cards = new Map<string, string>();
const cardFor = (origin: string, site?: string) => {
	const k = `${origin} ${site ?? ""}`;
	let c = cards.get(k);
	if (c === undefined) cards.set(k, (c = JSON.stringify(agentCard(origin, site))));
	return c;
};

/** GET /session/<id>: its view and expiry (a 404 once it has expired, or
 *  for an id that isn't one). /live: a WebSocket to the session's Durable
 *  Object, for a page on an allowed origin only. */
async function session(req: Request, env: Env, raw: string, live: boolean, origin: string | null, cors: Record<string, string>): Promise<Response> {
	const headers = { ...cors, "cache-control": "no-store" };
	const id = parseSessionId(raw);
	if (req.method !== "GET") return new Response("Method not allowed", { status: 405, headers });
	if (!id || !env.SESSION) return new Response("Not found", { status: 404, headers });
	try {
		const stub = env.SESSION.getByName(id);
		if (live) {
			if (!origin) return new Response("Forbidden", { status: 403 });
			return await stub.fetch(req);
		}
		const v = await stub.read();
		return v ? Response.json(v, { headers }) : new Response("Not found", { status: 404, headers });
	} catch {
		return new Response("Session unreachable", { status: 503, headers });
	}
}

/** PUT /session/<id>/theme: the theme card's edit (a whole Theme, checked
 *  by its schema: hex colours, the name's charset, nothing else), made
 *  readable and kept as set_theme keeps one (commitTheme), so every open
 *  page hears it. Answers the new view. A session that has expired, or
 *  never was, is a 404 and is not made: the page leaves it. CORS as the
 *  GET's; a browser asks first (OPTIONS), as for any JSON PUT. */
async function editTheme(req: Request, env: Env, raw: string, cors: Record<string, string>): Promise<Response> {
	const headers = { ...cors, "cache-control": "no-store" };
	if (req.method !== "PUT") return new Response("Method not allowed", { status: 405, headers });
	const id = parseSessionId(raw);
	if (!id || !env.SESSION) return new Response("Not found", { status: 404, headers });
	const text = await readBody(req);
	if (text === "too big") return new Response(`Requests are capped at ${MAX_BODY} bytes`, { status: 413, headers });
	let theme: Theme;
	try {
		theme = Theme.parse(JSON.parse(text));
	} catch {
		return new Response('Expected a theme: {"name", "paper", "ink", "accent", "prompt"}', { status: 400, headers });
	}
	try {
		const stub = env.SESSION.getByName(id);
		if (!(await stub.read())) return new Response("Not found", { status: 404, headers });
		return Response.json(await commitTheme(stub, theme), { headers });
	} catch {
		return new Response("Session unreachable", { status: 503, headers });
	}
}

/** One question in a conversation, as /ask and /a2a both ask it. */
export interface Asked {
	q: string;
	/** The signed state the conversation's last answer ended with. */
	state?: unknown;
	/** The session it runs in, by id (a new one, if a tool needs it). */
	session?: unknown;
	signal: AbortSignal;
}

/** Answers one question: the state checked, the model behind its limits
 *  and the day's budget, the session opened when a tool needs it. The
 *  events, ready to stream (/ask) or collect (/a2a). */
export async function converse(req: Request, env: Env, { load, connect = anthropicStream, log = console.log, waitUntil }: Deps, { q, state, session, signal }: Asked) {
	// A conversation: only with a key to sign it.
	const key = signingKey(env, log);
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
	const opts: AskOptions = { ...options(env, connect, turnLog, (m) => (spent += m)), signal, session: sessionFor(env.SESSION, session) };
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
	} else if (opts.model && (await limited(env, req, q, turnLog))) {
		delete opts.model;
		opts.limit = { reason: "rate", text: SLOW_DOWN };
	}
	if (opts.model)
		opts.model = budgeted(opts.model, { budget: env.BUDGET, id: `${cid}:${turns + 1}:${newCid()}`, spent: () => spent, log: turnLog, waitUntil });
	const loader = typeof load === "function" ? load : load.forLog(turnLog);
	return ask(q, loader, opts);
}
