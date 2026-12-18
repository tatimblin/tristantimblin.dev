// The /ask Worker. Datasets are read from the Data Worker (the ride log) or
// from what the site publishes at SITE_URL/chat-data/ (the posts index)
// (src/load.ts); the Spotify feed is read live.
// Routes and the event stream: src/handler.ts.

import { handle, type Env } from "./handler";
import { workerLoader } from "./load";

/** The daily budget's Durable Object class (wrangler.jsonc). */
export { Budget } from "./budget/do";
/** The sessions' Durable Object class (wrangler.jsonc). */
export { Session } from "./session/do";
/** The site's moments' Durable Object, and their producers (wrangler.jsonc). */
export { Live } from "./live/do";
export { Moments } from "./moments";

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
							...(env.DATA ? { data: env.DATA } : {}),
							memo,
							log,
						}),
				},
				waitUntil: (p) => ctx.waitUntil(p),
			},
		),
};
