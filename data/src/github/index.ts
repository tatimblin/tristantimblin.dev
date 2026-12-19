// GitHub contributions (api.ts), stored in D1 (collect.ts) and summarised
// for the card (read.ts) by summarise.ts, which holds github.json's shape and
// its privacy rules (summarise.test.ts). Releases (releases.ts) come with the
// daily run and, as they happen, from the release webhook. The tools are
// tools.ts.

import { requireSecret, type Source } from "../source";
import { collect } from "./collect";
import { snapshot } from "./read";
import { fromWebhook, MAX_BODY, removeRelease, signed, storeReleases } from "./releases";
import { githubContributions, githubDays, githubLanguages, githubProjects, githubReleases, githubStars, githubStreaks, githubUpstream } from "./tools";

export const github: Source = {
	name: "github",
	runs: [{ at: "05:20" }],
	async collect(env) {
		const r = await collect(env.DB, { token: requireSecret(env, "GITHUB_TOKEN") });
		return { rows: r.rows, note: `${r.requests} requests` };
	},
	// GitHub's webhook (repository webhooks or an App, content type
	// application/json, the Releases event), signed with the secret
	// GITHUB_WEBHOOK_SECRET: no secret or a bad X-Hub-Signature-256 is 401.
	// A body with no Content-Length or over MAX_BODY is 413, unread.
	// Anything else answers 200: a ping, another event or action, a draft or
	// someone else's or a private repository's release, all ignored. A
	// published release is stored, then /chat posts it unasked while it's
	// fresh (the ask Worker's Moments); a deleted or unpublished one's row
	// goes (a moment already showing is left to expire, never re-posted).
	async webhook(env, req) {
		const length = Number(req.headers.get("content-length") ?? NaN);
		if (!Number.isInteger(length) || length < 0 || length > MAX_BODY) return new Response("Payload too large", { status: 413 });
		const secret = typeof env.GITHUB_WEBHOOK_SECRET === "string" ? env.GITHUB_WEBHOOK_SECRET : "";
		const body = await req.arrayBuffer();
		if (body.byteLength > MAX_BODY) return new Response("Payload too large", { status: 413 });
		if (!(await signed(secret, body, req.headers.get("x-hub-signature-256")))) return false;
		const event = req.headers.get("x-github-event");
		const asked = fromWebhook(event, new TextDecoder().decode(body));
		return async () => {
			if (!asked) {
				console.log(JSON.stringify({ event: "webhook", source: "github", ignored: event }));
				return;
			}
			if ("remove" in asked) {
				const removed = await removeRelease(env.DB, asked.remove);
				console.log(JSON.stringify({ event: "webhook", source: "github", removed: `${asked.remove.repo}@${asked.remove.tag}`, rows: removed }));
				return;
			}
			const release = asked.add;
			const rows = await storeReleases(env.DB, [release]);
			console.log(JSON.stringify({ event: "webhook", source: "github", release: `${release.repo}@${release.tag}`, rows }));
			const ask = env.ASK as { release(): Promise<unknown> } | undefined;
			await ask?.release().catch((e: unknown) => console.log(JSON.stringify({ event: "moment", source: "github", error: String(e) })));
		};
	},
	snapshot,
	tools: {
		contributions: (db, i) => githubContributions(db, { days: i.days }),
		days: (db, i) => githubDays(db, { days: i.days }),
		projects: (db, i) => githubProjects(db, { days: i.days, limit: i.limit }),
		languages: (db, i) => githubLanguages(db, { days: i.days }),
		streaks: (db) => githubStreaks(db),
		stars: (db, i) => githubStars(db, { limit: i.limit }),
		upstream: (db, i) => githubUpstream(db, { limit: i.limit }),
		releases: (db, i, ctx) => githubReleases(db, { limit: i.limit, days: i.days }, ctx),
	},
};
