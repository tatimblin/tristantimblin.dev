// The /ask Worker's request handling, apart from its loader (src/index.ts,
// src/load.ts) so tests can hand it any data.
//
//   POST /ask  {"q": "and the week before?", "state": {…}}   a conversation
//   GET  /ask?q=how+far+have+you+biked                       one question
//   GET  /opening
//
// Each answer is a stream of events (NDJSON), one object per line, as
// src/core/events.ts describes.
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

import { ask, isSuggestion, MAX_QUESTION, opening, type AskOptions, type Load } from "./core/ask";
import { encodeEvent, type AskEvent } from "./core/events";
import { importKey, newCid, randomKey, sign, verify, type Transcript, type TranscriptTurn } from "./core/transcript";
import { anthropicStream, type StreamMessage } from "./ai/claude";
import { claudeModel } from "./ai/converse";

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
	/** Where the site publishes the chat's datasets (/chat-data/<name>).
	 *  Empty: the Worker answers from its bundled copies. A local SITE_URL
	 *  (localhost, 127.0.0.1) also marks local dev, for the signing key. */
	SITE_URL?: string;
	/** Signs conversation transcripts, a Worker secret: `wrangler secret
	 *  put CHAT_SIGNING_KEY`. Unset in local dev: a random key per isolate.
	 *  Unset anywhere else: every question stands alone. */
	CHAT_SIGNING_KEY?: string;
}

/** The longest POST body taken: a question and a transcript (24 KB at
 *  most, core/transcript.ts MAX_BYTES) with room for escaping. */
export const MAX_BODY = 64 * 1024;

/** What the visitor sees when their conversation couldn't be continued. */
export const FRESH_START = "(I lost track of our earlier conversation, so this starts a new one)";

/** True for a SITE_URL on this machine: `wrangler dev --env local`. */
const isLocal = (siteUrl: string | undefined) => {
	try {
		const host = new URL(siteUrl ?? "").hostname;
		return host === "localhost" || host === "127.0.0.1" || host === "[::1]";
	} catch {
		return false;
	}
};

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
	if (!isLocal(env.SITE_URL)) return null;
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
export function options(env: Env, connect: Connect = anthropicStream): AskOptions {
	if (env.AI_ENABLED !== "true" || !env.ANTHROPIC_API_KEY) return {};
	return { model: claudeModel(connect(env.ANTHROPIC_API_KEY)) };
}

export const SLOW_DOWN = "You're asking faster than I can think. Give me a minute, or try one of the suggestions.";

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

export async function handle(req: Request, env: Env, load: Load, connect: Connect = anthropicStream, log: (line: string) => void = console.log): Promise<Response> {
	const url = new URL(req.url);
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

	const opts: AskOptions = { ...options(env, connect), signal: leave.signal };
	// A conversation: only by POST, and only with a key to sign it.
	const key = post ? signingKey(env, log) : null;
	// The conversation: its id and the turns before this one (a new one
	// unless a state verifies).
	let cid = newCid();
	let turns = 0;
	if (key) {
		let history: Transcript = [];
		if (state !== undefined) {
			const v = await verify(await key, state);
			if (v.ok) ({ transcript: history, cid, turns } = v);
			else {
				log(JSON.stringify({ event: "chat_state", refused: v.reason }));
				opts.note = FRESH_START;
			}
		}
		opts.history = history;
		opts.onTurn = async (turn: TranscriptTurn | null) => {
			const next = turn ? [...history, turn] : history;
			return [{ type: "state", id: "x1", state: await sign(await key, next, Date.now(), { cid, turns: turns + (turn ? 1 : 0) }) }];
		};
	}
	// Over the rate: no model for this one (a suggestion still answers).
	if (opts.model && (await limited(env, req, q))) {
		delete opts.model;
		opts.unavailable = SLOW_DOWN;
	}
	return stream(ask(q, load, opts), cors, gone);
}
