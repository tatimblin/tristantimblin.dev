// github.json from D1 (summarise.ts decides what it publishes).

import type { DB } from "../db";
import type { CommitNode, Entry, PRNode, Repository } from "./api";
import { summarise } from "./summarise";

/** Days the card draws. */
export const DAYS = 733;

const iso = (s: number) => new Date(s * 1000).toISOString();

/** github.json from D1: the stored pieces rebuilt into summarise()'s input. */
export async function snapshot(db: DB, now: number) {
	const state = Object.fromEntries(
		(await db.prepare("SELECT key, value FROM github_state").all<{ key: string; value: string }>()).results.map((r) => [r.key, r.value]),
	);
	const days = await db.prepare("SELECT date, count FROM github_days ORDER BY date").all<{ date: string; count: number }>();
	const commits = await db
		.prepare(
			`SELECT c.repo, c.occurred_at, c.commits, r.name, r.url, r.private, r.lang, r.color
			 FROM github_commits c JOIN github_repos r ON r.key = c.repo WHERE c.occurred_at >= ?1`,
		)
		.bind(Number(state.from ?? 0))
		.all<{ repo: string; occurred_at: number; commits: number; name: string | null; url: string | null; private: number; lang: string | null; color: string | null }>();
	const prs = await db
		.prepare("SELECT url, repo, owner, number, occurred_at FROM github_prs WHERE occurred_at >= ?1")
		.bind(Number(state.started ?? 0))
		.all<{ url: string; repo: string; owner: string; number: number; occurred_at: number }>();
	const starRepos = (await db.prepare("SELECT stars FROM github_stars").all<{ stars: number }>()).results.map((r) => ({ stargazerCount: r.stars }));

	const commitRepos = new Map<string, Entry<CommitNode>>();
	for (const c of commits.results) {
		const repository: Repository = {
			id: c.repo,
			nameWithOwner: c.name,
			isPrivate: c.private !== 0,
			url: c.url,
			primaryLanguage: c.lang ? { name: c.lang, color: c.color } : null,
		};
		const e = commitRepos.get(c.repo) ?? { repository, nodes: [] };
		e.nodes.push({ occurredAt: iso(c.occurred_at), commitCount: c.commits });
		commitRepos.set(c.repo, e);
	}
	const prRepos = new Map<string, Entry<PRNode>>();
	for (const p of prs.results) {
		const e = prRepos.get(p.repo) ?? { repository: { id: p.repo, nameWithOwner: p.repo, isPrivate: false, owner: { login: p.owner } }, nodes: [] };
		e.nodes.push({ occurredAt: iso(p.occurred_at), pullRequest: { number: p.number, url: p.url } });
		prRepos.set(p.repo, e);
	}

	return summarise({
		viewer: {
			login: state.login,
			contributionsCollection: { contributionCalendar: { weeks: [{ contributionDays: days.results.map((d) => ({ date: d.date, contributionCount: d.count })) }] } },
		},
		commitRepos: [...commitRepos.values()],
		prRepos: [...prRepos.values()],
		starRepos,
		// A UTC date stamp, as the nightly job wrote.
		updated: new Date(now * 1000).toISOString().slice(0, 10),
		dayCount: DAYS,
	});
}
