// The daily run: the GraphQL API (api.ts) read whole, then written to D1 in
// one batch. api.ts refuses an empty calendar (a broken token reads as one),
// so nothing is written then.
//
// A private repository is stored as an opaque key, its visibility and its
// language only: its name, owner and URL never reach D1. Its pull requests
// and releases aren't stored at all.

import { chunks, type DB, type Statement } from "../db";
import { client, RELEASES, type Gathered, type StarRepo } from "./api";
import { backfilled, isHis, storeReleases, type Release } from "./releases";

export interface Deps {
	token: string;
	fetch?: typeof fetch;
}

/** Gathers every page, then stores it. Returns rows written and requests made. */
export async function collect(db: DB, deps: Deps) {
	// The daily run hasn't backfilled yet (a webhook's row doesn't count): read further back, once.
	const g = await client(deps.token, deps.fetch, { releases: (await backfilled(db)) ? RELEASES.recent : RELEASES.backfill }).gather();
	const rows = await store(db, g);
	// Every page of his public, non-fork repositories was read (api.ts
	// throws otherwise): a release row of any other goes (made private,
	// renamed, deleted). An empty list prunes nothing.
	const repos = g.starRepos.filter((r) => r.nameWithOwner && r.isPrivate === false).map((r) => r.nameWithOwner!);
	return { rows: rows + (await storeReleases(db, releasesOf(g.starRepos, g.viewer.login), { repos, backfilled: true })), requests: g.requests };
}

/** The published releases of the viewer's own public repositories: never
 *  a draft, nor a private one's. */
export function releasesOf(repos: StarRepo[], login: string): Release[] {
	return repos.flatMap((r) => {
		if (!r.nameWithOwner || !isHis(r.nameWithOwner, r.isPrivate, login)) return [];
		return (r.releases?.nodes ?? []).flatMap((n) => {
			const at = Date.parse(n?.publishedAt ?? "");
			if (!n?.tagName || n.isDraft || !n.url?.startsWith("https://") || !Number.isFinite(at)) return [];
			return [{ repo: r.nameWithOwner!, tag: n.tagName, name: n.name || null, url: n.url, publishedAt: Math.floor(at / 1000), lang: r.primaryLanguage?.name ?? null }];
		});
	});
}

const at = (iso: string) => Math.floor(Date.parse(iso) / 1000);

async function repoKey(id: string) {
	const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`github:${id}`));
	return [...new Uint8Array(d).slice(0, 8)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Writes one run's gathered payload, in one batch. Commits and pull
 *  requests inside this run's windows are replaced, so ones GitHub no longer
 *  counts go too; older ones stay. Returns rows written. */
async function store(db: DB, g: Gathered) {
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
