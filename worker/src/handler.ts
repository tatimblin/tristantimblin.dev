// The /ask Worker's request handling, apart from the bundled bike log
// (src/index.ts) so tests can hand it any sources.
//
//   GET  /ask?q=how+far+have+you+biked
//   POST /ask   {"q": "how far have you biked"}
//   GET  /opening
//
// Each answer is a stream of events (NDJSON), one object per line, as
// src/core/events.ts describes.

import { ask, MAX_QUESTION, opening, type AskOptions, type Sources } from "./core/ask";
import { encodeEvent, type AskEvent } from "./core/events";
import { anthropicCreate, claudeModel } from "./ai/claude";
import { workersAiModel, type AiBinding } from "./ai/workers-ai";
import { parseRides } from "./tools/biking";
import { readNowPlaying, SPOTIFY_SSE_URL } from "./tools/music";

export interface Env {
	/** "true" turns on the model path. Off by default (wrangler.jsonc). */
	AI_ENABLED?: string;
	/** Which model answers: "workers-ai" (the default) or "claude". */
	AI_PROVIDER?: string;
	/** The Workers AI binding (wrangler.jsonc). */
	AI?: AiBinding;
	/** An AI Gateway id to send Workers AI calls through, for caching and caps. */
	AI_GATEWAY?: string;
	/** For AI_PROVIDER "claude" only, a Worker secret: `wrangler secret put ANTHROPIC_API_KEY`. */
	ANTHROPIC_API_KEY?: string;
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

function stream(events: AsyncGenerator<AskEvent>, cors: Record<string, string>): Response {
	const enc = new TextEncoder();
	const body = new ReadableStream<Uint8Array>({
		async pull(ctrl) {
			try {
				const { done, value } = await events.next();
				if (done) return ctrl.close();
				ctrl.enqueue(enc.encode(encodeEvent(value)));
			} catch {
				ctrl.enqueue(enc.encode(encodeEvent({ type: "error", text: "Something broke on my end." })));
				ctrl.enqueue(enc.encode(encodeEvent({ type: "done" })));
				ctrl.close();
			}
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

/** The model runs only when AI_ENABLED is "true". Workers AI needs its
 *  binding; Claude (AI_PROVIDER "claude") needs its key. Without them, the
 *  Worker answers by keywords, as it does with the model off. */
export function options(env: Env): AskOptions {
	if (env.AI_ENABLED !== "true") return {};
	if ((env.AI_PROVIDER ?? "").trim().toLowerCase() === "claude")
		return env.ANTHROPIC_API_KEY ? { model: claudeModel(anthropicCreate(env.ANTHROPIC_API_KEY)) } : {};
	return env.AI ? { model: workersAiModel(env.AI, env.AI_GATEWAY || undefined) } : {};
}

export async function handle(req: Request, env: Env, src: Sources): Promise<Response> {
	const url = new URL(req.url);
	const origin = allowedOrigin(req.headers.get("origin"));
	const cors: Record<string, string> = origin
		? { "access-control-allow-origin": origin, vary: "origin", "access-control-allow-headers": "content-type" }
		: {};
	if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: { ...cors, "access-control-allow-methods": "GET, POST" } });
	if (url.pathname === "/opening" && req.method === "GET") return stream(opening(), cors);
	if (url.pathname !== "/ask") return new Response("Not found", { status: 404 });
	let q = "";
	if (req.method === "GET") q = url.searchParams.get("q") ?? "";
	else if (req.method === "POST") {
		try {
			const body = (await req.json()) as { q?: unknown };
			q = typeof body.q === "string" ? body.q : "";
		} catch {
			return new Response("Send JSON like {\"q\": \"...\"}", { status: 400, headers: cors });
		}
	} else return new Response("Method not allowed", { status: 405, headers: cors });
	if (q.length > MAX_QUESTION) return new Response(`Questions are capped at ${MAX_QUESTION} characters`, { status: 413, headers: cors });
	return stream(ask(q, src, options(env)), cors);
}
