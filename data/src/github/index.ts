// GitHub contributions (api.ts), stored in D1 (collect.ts) and summarised
// for the card (read.ts) by summarise.ts, which holds github.json's shape and
// its privacy rules (summarise.test.ts). The tools are tools.ts.

import { requireSecret, type Source } from "../source";
import { collect } from "./collect";
import { snapshot } from "./read";
import { githubContributions, githubDays, githubLanguages, githubProjects, githubStars, githubStreaks, githubUpstream } from "./tools";

export const github: Source = {
	name: "github",
	runs: [{ at: "05:20" }],
	async collect(env) {
		const r = await collect(env.DB, { token: requireSecret(env, "GITHUB_TOKEN") });
		return { rows: r.rows, note: `${r.requests} requests` };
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
	},
};
