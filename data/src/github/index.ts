// GitHub contributions (api.ts), stored in D1 and summarised for the card
// by the same lib.mjs the nightly job used, so github.json keeps its shape
// and its privacy rules (tools/github-stats/lib.mjs, lib.test.mjs).
//
// A private repository is stored as an opaque key, its visibility and its
// language only: its name, owner and URL never reach D1. Its pull requests
// aren't stored at all.

import { summarise as summariseJS } from "../../../tools/github-stats/lib.mjs";
import { chunks, type DB, type Statement } from "../db";
import type { Source } from "../source";
import { client, type CommitNode, type Entry, type Gathered, type PRNode, type Repository } from "./api";
import { contributions, stars, streaks, upstream } from "./tools";

// lib.mjs's JSDoc-less defaults type its input too narrowly for TS.
const summarise = summariseJS as unknown as (input: Record<string, unknown>) => ReturnType<typeof summariseJS>;

/** Days the card draws (fetch.mjs DAYS). */
export const DAYS = 733;

const at = (iso: string) => Math.floor(Date.parse(iso) / 1000);
const iso = (s: number) => new Date(s * 1000).toISOString();

async function repoKey(id: string) {
	const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`github:${id}`));
	return [...new Uint8Array(d).slice(0, 8)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Writes one run's gathered payload, in one batch. Commits and pull
 *  requests inside this run's windows are replaced, so ones GitHub no longer
 *  counts go too; older ones stay. Returns rows written. */
export async function store(db: DB, g: Gathered) {
	const days = new Map<string, number>();
	for (const w of [...g.earlierWeeks, ...(g.viewer.contributionsCollection.contributionCalendar.weeks ?? [])])
		for (const d of w.contributionDays ?? []) if (d?.date) days.set(d.date, d.contributionCount ?? 0);

	const repos = new Map<string, unknown[]>();
	const commits = new Map<string, unknown[]>();
	let from = at(g.from);
	for (const e of g.commitRepos) {
		const r = e.repository;
		if (!r?.id) continue;
		const key = await repoKey(r.id);
		const pub = r.isPrivate === false;
		repos.set(key, [key, pub ? (r.nameWithOwner ?? null) : null, pub ? (r.url ?? null) : null, pub ? 0 : 1, r.primaryLanguage?.name ?? null, r.primaryLanguage?.color ?? null]);
		for (const n of e.nodes) {
			if (!n?.occurredAt) continue;
			const t = at(n.occurredAt);
			from = Math.min(from, t);
			// A repository in both windows can't share a day; summing is safe.
			const k = `${key}\n${t}`;
			commits.set(k, [key, t, ((commits.get(k)?.[2] as number) ?? 0) + (Number(n.commitCount) || 0)]);
		}
	}

	const started = at(g.viewer.contributionsCollection.startedAt);
	const prs: unknown[][] = [];
	for (const e of g.prRepos) {
		const r = e.repository;
		if (r?.isPrivate !== false || !r.nameWithOwner || !r.owner?.login) continue;
		for (const n of e.nodes)
			if (n?.pullRequest?.url && n.occurredAt) prs.push([n.pullRequest.url, r.nameWithOwner, r.owner.login, n.pullRequest.number, at(n.occurredAt)]);
	}
	const starRows = g.starRepos.filter((r) => r.nameWithOwner && r.url).map((r) => [r.nameWithOwner, r.url, r.primaryLanguage?.name ?? null, Math.max(0, Number(r.stargazerCount) || 0)]);

	const rows = (sql: string, all: unknown[][]): Statement[] => chunks(all).map((c) => db.prepare(sql).bind(JSON.stringify(c)));
	const col = (i: number) => `json_extract(value, '$[${i}]')`;
	await db.batch([
		...rows(`INSERT OR REPLACE INTO github_days (date, count) SELECT ${col(0)}, ${col(1)} FROM json_each(?1)`, [...days]),
		...rows(`INSERT OR REPLACE INTO github_repos (key, name, url, private, lang, color) SELECT ${[0, 1, 2, 3, 4, 5].map(col)} FROM json_each(?1)`, [...repos.values()]),
		db.prepare("DELETE FROM github_commits WHERE occurred_at >= ?1").bind(from),
		...rows(`INSERT INTO github_commits (repo, occurred_at, commits) SELECT ${[0, 1, 2].map(col)} FROM json_each(?1)`, [...commits.values()]),
		db.prepare("DELETE FROM github_prs WHERE occurred_at >= ?1").bind(started),
		...rows(`INSERT OR REPLACE INTO github_prs (url, repo, owner, number, occurred_at) SELECT ${[0, 1, 2, 3, 4].map(col)} FROM json_each(?1)`, prs),
		db.prepare("DELETE FROM github_stars"),
		...rows(`INSERT OR REPLACE INTO github_stars (name, url, lang, stars) SELECT ${[0, 1, 2, 3].map(col)} FROM json_each(?1)`, starRows),
		...rows(`INSERT OR REPLACE INTO github_state (key, value) SELECT ${col(0)}, ${col(1)} FROM json_each(?1)`, [
			["login", g.viewer.login],
			["from", String(from)],
			["started", String(started)],
		]),
	]);
	return days.size + repos.size + commits.size + prs.length + starRows.length;
}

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

export const github: Source = {
	name: "github",
	cron: "47 13 * * *",
	async collect(env) {
		if (!env.GITHUB_TOKEN) throw new Error("GITHUB_TOKEN is not set");
		const g = await client(String(env.GITHUB_TOKEN)).gather();
		const rows = await store(env.DB, g);
		return { rows, note: `${g.requests} requests` };
	},
	snapshot,
	tools: {
		contributions: (db, i) => contributions(db, i),
		streaks: (db) => streaks(db),
		stars: (db, i) => stars(db, i),
		upstream: (db, i) => upstream(db, i),
	},
};
