// The /ask Worker's request handling, apart from the bundled bike log
// (src/index.ts) so tests can hand it any sources.
//
//   GET  /ask?q=how+far+have+you+biked
//   GET  /opening
//
// Each answer is a stream of events (NDJSON), one object per line, as
// src/core/events.ts describes.

import { ask, isSuggestion, MAX_QUESTION, opening, type AskOptions, type Sources } from "./core/ask";
import { encodeEvent, type AskEvent } from "./core/events";
import { anthropicCreate, claudeModel } from "./ai/claude";
import { workersAiModel, type AiBinding } from "./ai/workers-ai";
import { parseRides } from "./tools/biking";
import { readNowPlaying, SPOTIFY_SSE_URL } from "./tools/music";

/** The part of the Workers rate limit binding this file uses. */
export interface RateLimit {
	limit(o: { key: string }): Promise<{ success: boolean }>;
}

export interface Env {
	/** "true" turns on the model path. Off by default (wrangler.jsonc). */
	AI_ENABLED?: string;
	/** Which model answers: "claude" (the default) or "workers-ai". */
	AI_PROVIDER?: string;
	/** The Workers AI binding (wrangler.jsonc). */
	AI?: AiBinding;
	/** An AI Gateway id to send Workers AI calls through, for caching and caps. */
	AI_GATEWAY?: string;
	/** For Claude (the default provider), a Worker secret: `wrangler secret put ANTHROPIC_API_KEY`. */
	ANTHROPIC_API_KEY?: string;
	/** Caps typed questions per visitor (wrangler.jsonc `ratelimits`). Missing
 *  in tests and `wrangler dev --env local`, where nothing is capped. */
	ASK_LIMIT?: RateLimit;
	SPOTIFY_SSE_URL?: string;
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
export function stream(events: AsyncGenerator<AskEvent>, cors: Record<string, string>): Response {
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
			void events.return(undefined);
		},
	});
	return new Response(body, {
		headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store", ...cors },
	});
}

/** The live sources: the bundled bike log and the Spotify feed. */
export function sources(env: Env, csv: string, fetchImpl: typeof fetch = fetch): Sources {
	return {
		rides: () => parseRides(csv),
		nowPlaying: () => readNowPlaying(fetchImpl, env.SPOTIFY_SSE_URL || SPOTIFY_SSE_URL),
	};
}

/** The model runs only when AI_ENABLED is "true". Claude, the default,
 *  needs its key; Workers AI (AI_PROVIDER "workers-ai") needs its binding.
 *  Without one, typed questions are told the AI isn't on, and suggestions
 *  still answer. */
export function options(env: Env): AskOptions {
	if (env.AI_ENABLED !== "true") return {};
	if ((env.AI_PROVIDER ?? "").trim().toLowerCase() === "workers-ai")
		return env.AI ? { model: workersAiModel(env.AI, env.AI_GATEWAY || undefined) } : {};
	return env.ANTHROPIC_API_KEY ? { model: claudeModel(anthropicCreate(env.ANTHROPIC_API_KEY)) } : {};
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

export async function handle(req: Request, env: Env, src: Sources): Promise<Response> {
	const url = new URL(req.url);
	const origin = allowedOrigin(req.headers.get("origin"));
	const cors: Record<string, string> = origin
		? { "access-control-allow-origin": origin, vary: "origin", "access-control-allow-headers": "content-type" }
		: {};
	if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: { ...cors, "access-control-allow-methods": "GET" } });
	if (req.method !== "GET") return new Response("Method not allowed", { status: 405, headers: cors });
	if (url.pathname === "/opening") return stream(opening(), cors);
	if (url.pathname !== "/ask") return new Response("Not found", { status: 404, headers: cors });
	const q = url.searchParams.get("q") ?? "";
	if (q.length > MAX_QUESTION) return new Response(`Questions are capped at ${MAX_QUESTION} characters`, { status: 413, headers: cors });
	const opts = options(env);
	if (opts.model && (await limited(env, req, q))) return stream(ask(q, src, { unavailable: SLOW_DOWN }), cors);
	return stream(ask(q, src, opts), cors);
}
