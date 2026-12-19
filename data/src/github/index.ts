// GitHub contributions (api.ts), stored in D1 (collect.ts) and summarised
// for the card (read.ts) by summarise.ts, which holds github.json's shape and
// its privacy rules (summarise.test.ts). Releases (releases.ts) come with the
// daily run and, as they happen, from the release webhook. The tools are
// tools.ts.

import { requireSecret, type Source } from "../source";
import { collect } from "./collect";
import { snapshot } from "./read";
import { fromWebhook, signed, storeReleases } from "./releases";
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
	// Anything else answers 200: a ping, another event or action, a draft or
	// someone else's or a private repository's release, all ignored. A
	// published release is stored, then /chat posts it unasked while it's
	// fresh (the ask Worker's Moments).
	async webhook(env, req) {
		const secret = typeof env.GITHUB_WEBHOOK_SECRET === "string" ? env.GITHUB_WEBHOOK_SECRET : "";
		const body = await req.arrayBuffer();
		if (!(await signed(secret, body, req.headers.get("x-hub-signature-256")))) return false;
		const event = req.headers.get("x-github-event");
		const release = fromWebhook(event, new TextDecoder().decode(body));
		return async () => {
			if (!release) {
				console.log(JSON.stringify({ event: "webhook", source: "github", ignored: event }));
				return;
			}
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
