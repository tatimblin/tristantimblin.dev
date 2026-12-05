#!/usr/bin/env bun
/**
 * Fetches the data behind the GitHub card (src/widgets/github/) and writes it
 * to github.json, which the card imports at build time (Vite inlines it: no
 * runtime fetch, no token shipped to the client). The nightly workflow
 * (.github/workflows/nightly.yml) runs this and commits the JSON if it
 * changed.
 *
 * One GraphQL query against the *viewer* (the token's owner), paged:
 *   1. The contribution calendar for the past two years (two requests: one
 *      window is at most a year): each day's count. Querying `viewer` (not a named user) counts private
 *      contributions whatever the profile's visibility.
 *   2. commitContributionsByRepository: each repository's commit days and
 *      its primary language, which become `dayLanguages` (date → {language:
 *      commits}), and each day's project: the repository with the most of
 *      its commits, named only if it is public (`repos`, and each day's
 *      index into it in `days`); a private one is never written.
 *   3. pullRequestContributionsByRepository: pull requests, of which only
 *      those to someone else's public repository are kept (`upstream`).
 *   4. The viewer's own public, non-fork repositories' star counts, summed
 *      (`stars`, the card's headline): the total only.
 * What is published is decided in lib.mjs summarise(), and held by
 * lib.test.mjs.
 *
 * Auth: a token in $GH_PAT (the nightly secret), or $GITHUB_TOKEN for a
 * manual run. For a private repository's commits to carry its language the
 * token must be able to read that repository: GitHub otherwise counts them
 * in the calendar as "restricted" contributions with no repository at all,
 * and those days read as grey activity with no language.
 *
 * Usage: GITHUB_TOKEN=$(gh auth token) bun tools/github-stats/fetch.mjs
 * Output is committed, so neither the build nor CI depends on running it live.
 */

import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { summarise } from "./lib.mjs";

// How many days of the calendar to publish: two years, and always the same
// number. The card's spiral draws its days round today out past every edge
// of the card, and today sits below the label rather than in the middle on
// a phone's card, so the far corners need more than one year's days; the
// entrance's replay looks 14 days further back from its outermost drawn
// slot (~718), so 733 keeps every slot it paints in the data
// (src/widgets/github/shared.ts). GitHub gives at most a year a request, so
// the year before the last is a second window (main).
const DAYS = 733;
const YEAR_MS = 365 * 864e5;
// Commit days (or PRs) per repository per request: the API's maximum. A
// repository with more is paged (see gather).
const PAGE = 100;

const OUT_PATH = fileURLToPath(new URL("../../src/data/github.json", import.meta.url));

// `$after` pages every repository's contributions at once: the connection's
// cursors are offsets, the same for every repository, so a request with one
// repository's end cursor carries on each repository that had that cursor.
// `window` is the collection's arguments: none for the past year, or a
// from/to pair for an earlier one.
const QUERY = (window) => `
query ($after: String) {
  viewer {
    login
    contributionsCollection${window} {
      startedAt
      contributionCalendar {
        weeks { contributionDays { date contributionCount } }
      }
      commitContributionsByRepository(maxRepositories: 100) {
        repository { id nameWithOwner isPrivate url primaryLanguage { name color } }
        contributions(first: ${PAGE}, after: $after) {
          pageInfo { hasNextPage endCursor }
          nodes { occurredAt commitCount }
        }
      }
      pullRequestContributionsByRepository(maxRepositories: 100) {
        repository { id nameWithOwner isPrivate owner { login } }
        contributions(first: ${PAGE}, after: $after) {
          pageInfo { hasNextPage endCursor }
          nodes { occurredAt pullRequest { number url } }
        }
      }
    }
  }
}`;

// The stars: every public, non-fork repository the viewer owns, a page of
// 100 at a time. Only the counts are read, and only their sum is published.
const STARS = `
query ($after: String) {
  viewer {
    repositories(first: 100, after: $after, ownerAffiliations: OWNER, isFork: false, privacy: PUBLIC) {
      pageInfo { hasNextPage endCursor }
      nodes { stargazerCount }
    }
  }
}`;

async function query(token, after, window = "") {
	return graphql(token, QUERY(window), { after });
}

/** Every page of the viewer's own public repositories' star counts. */
async function starRepos(token) {
	const nodes = [];
	let after = null;
	for (let page = 0; page < 50; page++) {
		const repos = (await graphql(token, STARS, { after }))?.repositories;
		nodes.push(...(repos?.nodes ?? []));
		if (!repos?.pageInfo?.hasNextPage) break;
		after = repos.pageInfo.endCursor;
	}
	return nodes;
}

async function graphql(token, query, variables) {
	const res = await fetch("https://api.github.com/graphql", {
		method: "POST",
		headers: {
			Authorization: `bearer ${token}`,
			"Content-Type": "application/json",
			// GitHub requires a User-Agent on API requests.
			"User-Agent": "whois.timblin.io-github-widget",
		},
		body: JSON.stringify({ query, variables }),
		signal: AbortSignal.timeout(30_000),
	});
	if (!res.ok) throw new Error(`GitHub API HTTP ${res.status} ${res.statusText}`);
	const payload = await res.json();
	if (payload.errors?.length) throw new Error(`GraphQL errors: ${JSON.stringify(payload.errors)}`);
	return payload.data?.viewer;
}

/**
 * Every page of one ...ByRepository list's nodes, gathered per repository
 * (by its id, which goes no further than this). `pick` reads the list off a
 * viewer payload; `first` is the first page's.
 */
async function gather(token, first, pick, window = "") {
	const repos = new Map();
	const add = (list, only) => {
		for (const e of list ?? []) {
			const id = e?.repository?.id;
			if (!id || (only && !only.has(id))) continue;
			const entry = repos.get(id) ?? { repository: e.repository, nodes: [] };
			entry.nodes.push(...(e.contributions?.nodes ?? []));
			repos.set(id, entry);
		}
	};
	let list = pick(first);
	add(list);
	for (let round = 0; round < 20; round++) {
		const more = (list ?? []).filter((e) => e.contributions?.pageInfo?.hasNextPage);
		if (!more.length) break;
		const after = more[0].contributions.pageInfo.endCursor;
		const ids = new Set(
			more.filter((e) => e.contributions.pageInfo.endCursor === after).map((e) => e.repository.id),
		);
		list = pick(await query(token, after, window)).filter((e) => ids.has(e?.repository?.id));
		add(list, ids);
	}
	return [...repos.values()];
}

async function main() {
	const token = process.env.GH_PAT || process.env.GITHUB_TOKEN;
	if (!token) {
		console.error("::error::GH_PAT (or GITHUB_TOKEN) is not set: cannot query the GitHub API.");
		process.exit(1);
	}

	const viewer = await query(token, null);

	// Stale-auth guard: never commit an empty calendar; a broken token would
	// otherwise wipe the card.
	const rawWeeks = viewer?.contributionsCollection?.contributionCalendar?.weeks ?? [];
	if (!rawWeeks.some((w) => w.contributionDays?.some((d) => d.contributionCount > 0))) {
		console.error("::error::Contribution calendar is empty: auth likely broken. Not writing.");
		process.exit(1);
	}

	// The year before: its calendar and its commits' languages (its PRs are
	// not "upstream this year", so they are not asked for).
	const started = Date.parse(viewer.contributionsCollection.startedAt);
	const earlier = `(from: "${new Date(started - YEAR_MS).toISOString()}", to: "${new Date(started - 1000).toISOString()}")`;
	const before = await query(token, null, earlier);

	const commits = (v) => v?.contributionsCollection?.commitContributionsByRepository ?? [];
	const prs = (v) => v?.contributionsCollection?.pullRequestContributionsByRepository ?? [];
	const out = summarise({
		viewer,
		earlierWeeks: before?.contributionsCollection?.contributionCalendar?.weeks ?? [],
		commitRepos: [...(await gather(token, before, commits, earlier)), ...(await gather(token, viewer, commits))],
		prRepos: await gather(token, viewer, prs),
		starRepos: await starRepos(token),
		// UTC date stamp (the workflow runs on a UTC cron).
		updated: new Date().toISOString().slice(0, 10),
		dayCount: DAYS,
	});

	await writeFile(OUT_PATH, `${JSON.stringify(out, null, "\t")}\n`, "utf8");
	console.log(
		`Wrote ${OUT_PATH}: ${out.stars} stars, ${out.days.length} days, ` +
			`${Object.keys(out.dayLanguages).length} language days, ${out.upstream.length} upstream PRs.`,
	);
}

main().catch((err) => {
	console.error(`::error::${err?.stack ?? err}`);
	process.exit(1);
});
