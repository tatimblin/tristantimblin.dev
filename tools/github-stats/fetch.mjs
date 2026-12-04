#!/usr/bin/env bun
/**
 * Fetches the data behind the GitHub card (src/widgets/github/) and writes it
 * to github.json, which the card imports at build time (Vite inlines it: no
 * runtime fetch, no token shipped to the client). The nightly workflow
 * (.github/workflows/nightly.yml) runs this and commits the JSON if it
 * changed.
 *
 * One GraphQL query against the *viewer* (the token's owner), paged:
 *   1. The contribution calendar for the past year: the total and each day's
 *      count/level. Querying `viewer` (not a named user) counts private
 *      contributions whatever the profile's visibility.
 *   2. commitContributionsByRepository: each repository's commit days and
 *      its primary language, which become `dayLanguages` (date → {language:
 *      commits}); the repositories themselves are never written.
 *   3. pullRequestContributionsByRepository: pull requests, of which only
 *      those to someone else's public repository are kept (`upstream`).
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

// How many trailing weeks of the calendar to keep: the whole year. The card's
// spiral draws a year of days around today, past every edge of the card.
const WEEKS_TO_KEEP = 53;
// Commit days (or PRs) per repository per request: the API's maximum. A
// repository with more is paged (see gather).
const PAGE = 100;

const OUT_PATH = fileURLToPath(new URL("../../src/data/github.json", import.meta.url));

// `$after` pages every repository's contributions at once: the connection's
// cursors are offsets, the same for every repository, so a request with one
// repository's end cursor carries on each repository that had that cursor.
const QUERY = `
query ($after: String) {
  viewer {
    login
    contributionsCollection {
      contributionCalendar {
        totalContributions
        weeks { contributionDays { date contributionCount contributionLevel } }
      }
      commitContributionsByRepository(maxRepositories: 100) {
        repository { id primaryLanguage { name color } }
        contributions(first: ${PAGE}, after: $after) {
          pageInfo { hasNextPage endCursor }
          nodes { occurredAt commitCount }
        }
      }
      pullRequestContributionsByRepository(maxRepositories: 100) {
        repository { id nameWithOwner isPrivate owner { login } }
        contributions(first: ${PAGE}, after: $after) {
          pageInfo { hasNextPage endCursor }
          nodes { occurredAt pullRequest { number title url state } }
        }
      }
    }
  }
}`;

async function query(token, after) {
	const res = await fetch("https://api.github.com/graphql", {
		method: "POST",
		headers: {
			Authorization: `bearer ${token}`,
			"Content-Type": "application/json",
			// GitHub requires a User-Agent on API requests.
			"User-Agent": "whois.timblin.io-github-widget",
		},
		body: JSON.stringify({ query: QUERY, variables: { after } }),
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
async function gather(token, first, pick) {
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
		list = pick(await query(token, after)).filter((e) => ids.has(e?.repository?.id));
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

	const commits = (v) => v?.contributionsCollection?.commitContributionsByRepository ?? [];
	const prs = (v) => v?.contributionsCollection?.pullRequestContributionsByRepository ?? [];
	const out = summarise({
		viewer,
		commitRepos: await gather(token, viewer, commits),
		prRepos: await gather(token, viewer, prs),
		// UTC date stamp (the workflow runs on a UTC cron).
		updated: new Date().toISOString().slice(0, 10),
		weeksToKeep: WEEKS_TO_KEEP,
	});

	await writeFile(OUT_PATH, `${JSON.stringify(out, null, "\t")}\n`, "utf8");
	console.log(
		`Wrote ${OUT_PATH}: ${out.totalContributions} contributions, ${out.weeks.length} weeks, ` +
			`${Object.keys(out.dayLanguages).length} language days, ${out.upstream.length} upstream PRs.`,
	);
}

main().catch((err) => {
	console.error(`::error::${err?.stack ?? err}`);
	process.exit(1);
});
