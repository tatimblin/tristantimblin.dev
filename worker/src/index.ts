// The /ask Worker. Datasets are read from the Data Worker (the ride log) or
// from what the site publishes at SITE_URL/chat-data/ (the posts index),
// cached, with the copy bundled here at deploy as the fallback
// (src/load.ts); the Spotify feed is read live.
// Routes and the event stream: src/handler.ts.

import { handle, type Env } from "./handler";
import { workerLoader } from "./load";
import { SNAPSHOTS } from "./snapshots";

/** The daily budget's Durable Object class (wrangler.jsonc). */
export { Budget } from "./budget/do";

/** Values loaded in this isolate, shared across its requests. */
const memo = new Map<string, { until: number; value: unknown }>();

export default {
	fetch: (req: Request, env: Env, ctx: { waitUntil(p: Promise<unknown>): void }) =>
		handle(
			req,
			env,
			{
				load: {
					// Made per request, so its log lines carry the conversation.
					forLog: (log) =>
						workerLoader({
							siteUrl: env.SITE_URL,
							snapshots: SNAPSHOTS,
							env: { SPOTIFY_SSE_URL: env.SPOTIFY_SSE_URL },
							...(env.DATA ? { data: env.DATA } : {}),
							cache: typeof caches === "undefined" ? null : (caches as unknown as { default: Cache }).default,
							memo,
							waitUntil: (p) => ctx.waitUntil(p),
							log,
						}),
				},
				waitUntil: (p) => ctx.waitUntil(p),
			},
		),
};
