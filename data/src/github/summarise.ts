/**
 * What the GitHub card publishes, decided from the GraphQL payload (pure: no
 * network, no clock; data/src/github/ does both and hands the pieces in here).
 *
 * github.json is committed to a PUBLIC repo and inlined into the page, and
 * many of the viewer's repositories are private, so this is the one place
 * that decides what leaves the API, and summarise.test.ts holds it:
 *
 *   - `dayLanguages` is date → {language: commits}. The repository a commit
 *     went to is used only to look up its primary language and is then
 *     dropped: NEVER a repository's name, owner, id or URL, public or not.
 *   - `languageColors` is language → linguist colour (GitHub's own), for the
 *     languages in `dayLanguages` only.
 *   - `days` is the calendar: [date, contributions, project] a day, the
 *     project an index into `repos` or null.
 *   - `repos` is the PUBLIC repositories that were a day's project: name
 *     (owner/name), URL and primary language. A day's project is the
 *     repository with the most of its commits; when that one is private
 *     (or a private one ties it) the day has none, even if a smaller public
 *     repository had commits that day. A private repository's name, owner
 *     or URL is never read into the output. The pick is only as good as
 *     what the token sees: a private repository it cannot see (restricted
 *     contributions), or one past the query's 100 repositories a window,
 *     cannot null its day, so on such a day a smaller PUBLIC repository may
 *     be named instead. That names nothing private (only public repositories
 *     are ever listed); it can just name a day's second project as its first.
 *   - `stars` is one number: the stars on the viewer's own public, non-fork
 *     repositories, summed. Not which repositories, nor any one's count.
 *   - `upstream` is the viewer's pull requests to OTHER people's PUBLIC
 *     repositories ("upstream" open source): those are public on GitHub
 *     already. A private repository, or one the viewer owns, is never listed,
 *     whatever its visibility.
 *
 * Days are the calendar's days. GitHub reports a commit day as local midnight
 * in the viewer's time zone (08:00Z in winter, 07:00Z in summer, Pacific),
 * and a pull request at the moment it was opened, so both go through the
 * same local date: a PR opened at 21:30 Pacific (04:30Z the next day) marks
 * the day the calendar counted it on.
 */

import { addDays, localDate } from "@whois/domain/time";
import type { CommitNode, Entry, PRNode, Repository, Week } from "./api";

/** An ISO instant → its Pacific YYYY-MM-DD. */
const dayOf = (iso: string) => localDate(new Date(iso));

/** A calendar day: [date, contributions]. */
export type Day = [string, number];
/** date → {language: commits}. */
export type DayLanguages = Record<string, Record<string, number>>;

/**
 * The calendar's last `count` days as [date, contributions], oldest first,
 * from one or more windows' contributionCalendar weeks (a window is at most a
 * year; the card draws more than one). Days are merged by date, a later
 * window's winning where two overlap. Always exactly `count` days, ending on
 * the newest: a day before the windows reach is 0 (the card's outermost
 * slots are then empty, not missing).
 */
export function calendarDays(rawWeeks: readonly (Partial<Week> | null | undefined)[] | null | undefined, count: number): Day[] {
	const byDate = new Map<string, number>();
	for (const w of rawWeeks ?? [])
		for (const d of w?.contributionDays ?? []) if (d?.date) byDate.set(d.date, d.contributionCount ?? 0);
	const last = [...byDate.keys()].sort().at(-1);
	if (!last) return [];
	return Array.from({ length: count }, (_, i) => {
		const date = addDays(last, -(count - 1 - i));
		return [date, byDate.get(date) ?? 0];
	});
}

/**
 * Commits per language per day, from commitContributionsByRepository's
 * entries ({repository: {primaryLanguage}, nodes: [{occurredAt, commitCount}]},
 * every page of nodes gathered). A repository with no primary language adds
 * nothing (its days read as activity without a language). Dates ascending;
 * each day's languages by name, so the file diffs quietly.
 */
export function dayLanguages(commitRepos: readonly Entry<CommitNode>[] | null | undefined): DayLanguages {
	const byDay = new Map<string, Record<string, number>>();
	for (const entry of commitRepos ?? []) {
		const lang = entry?.repository?.primaryLanguage?.name;
		if (!lang) continue;
		for (const node of entry.nodes ?? []) {
			const n = Number(node?.commitCount) || 0;
			if (n <= 0 || !node.occurredAt) continue;
			const date = dayOf(node.occurredAt);
			const day = byDay.get(date) ?? ({} as Record<string, number>);
			day[lang] = (day[lang] ?? 0) + n;
			byDay.set(date, day);
		}
	}
	return Object.fromEntries(
		[...byDay.keys()].sort().map((date) => {
			const day = byDay.get(date)!;
			return [date, Object.fromEntries(Object.keys(day).sort().map((k) => [k, day[k]!]))];
		}),
	);
}

/**
 * Each day's project: date → the repository (an entry's `repository`) with
 * the most of that day's commits, across every window's entries (a
 * repository may appear once per window), or null when that is private or
 * a private one ties it. Visibility unknown counts as private. Only what the
 * payload holds is weighed: a repository the token cannot see, or past the
 * query's 100 a window, is not here, and cannot outweigh a public one.
 */
export function dayProjects(commitRepos: readonly Entry<CommitNode>[] | null | undefined): Map<string, Repository | null> {
	const byDay = new Map<string, Map<string, { repository: Repository; n: number }>>();
	for (const entry of commitRepos ?? []) {
		const repo = entry?.repository;
		if (!repo?.id) continue;
		for (const node of entry.nodes ?? []) {
			const n = Number(node?.commitCount) || 0;
			if (n <= 0 || !node.occurredAt) continue;
			const date = dayOf(node.occurredAt);
			const day = byDay.get(date) ?? new Map();
			const at = day.get(repo.id) ?? { repository: repo, n: 0 };
			at.n += n;
			day.set(repo.id, at);
			byDay.set(date, day);
		}
	}
	const out = new Map<string, Repository | null>();
	for (const [date, day] of byDay) {
		const top = Math.max(...[...day.values()].map((r) => r.n));
		const leaders = [...day.values()].filter((r) => r.n === top);
		const pub = leaders.every((r) => r.repository.isPrivate === false && r.repository.url);
		// Ties between public repositories: the name, for a stable file.
		leaders.sort((a, b) => String(a.repository.nameWithOwner).localeCompare(String(b.repository.nameWithOwner)));
		out.set(date, pub ? leaders[0]!.repository : null);
	}
	return out;
}

/** The public repositories that are a day's project, as published: a table
 *  (by name) and, per calendar day, an index into it or null. */
export function projectTable(days: readonly Day[], projects: Map<string, Repository | null>) {
	const repos: { name: Repository["nameWithOwner"]; url: Repository["url"]; lang: string | null }[] = [];
	const at = new Map<Repository["nameWithOwner"], number>();
	const index = days.map(([date]) => {
		const repo = projects.get(date);
		if (!repo || repo.isPrivate !== false) return null;
		if (!at.has(repo.nameWithOwner)) {
			at.set(repo.nameWithOwner, repos.length);
			repos.push({ name: repo.nameWithOwner, url: repo.url, lang: repo.primaryLanguage?.name ?? null });
		}
		return at.get(repo.nameWithOwner)!;
	});
	return { repos, index };
}

/** Linguist colour for each language that has a commit day. */
export function languageColors(commitRepos: readonly Entry<CommitNode>[] | null | undefined, days: DayLanguages) {
	const used = new Set(Object.values(days).flatMap((d) => Object.keys(d)));
	const out: Record<string, string> = {};
	for (const entry of commitRepos ?? []) {
		const l = entry?.repository?.primaryLanguage;
		const color = l?.color;
		if (l?.name && used.has(l.name) && color && /^#[0-9a-f]{3,6}$/i.test(color)) out[l.name] = color.toLowerCase();
	}
	return Object.fromEntries(Object.keys(out).sort().map((k) => [k, out[k]]));
}

/**
 * Pull requests to someone else's public repository, oldest first, from
 * pullRequestContributionsByRepository. Anything private, or owned by the
 * viewer (`login`), is dropped before a single field of it is read.
 */
export function upstreamPRs(prRepos: readonly Entry<PRNode>[] | null | undefined, login: string) {
	const out: { date: string; repo: Repository["nameWithOwner"]; number: number; url: string }[] = [];
	for (const entry of prRepos ?? []) {
		const repo = entry?.repository;
		if (!repo || repo.isPrivate !== false) continue;
		const owner = repo.owner?.login;
		if (!owner || owner.toLowerCase() === String(login).toLowerCase()) continue;
		for (const node of entry.nodes ?? []) {
			const pr = node?.pullRequest;
			if (!pr?.url || !node.occurredAt) continue;
			out.push({
				date: dayOf(node.occurredAt),
				repo: repo.nameWithOwner,
				number: pr.number,
				url: pr.url,
			});
		}
	}
	return out.sort((a, b) => a.date.localeCompare(b.date) || a.url.localeCompare(b.url));
}

/** The stars on a list of repositories ({stargazerCount}), summed. */
export const totalStars = (repos: readonly ({ stargazerCount?: unknown } | null | undefined)[] | null | undefined) =>
	(repos ?? []).reduce((sum, r) => sum + Math.max(0, Number(r?.stargazerCount) || 0), 0);

/**
 * github.json. `viewer` is the past year's payload; `earlierWeeks` the
 * calendar weeks of any windows before it (oldest first). `commitRepos` are
 * every window's commit days (any repository listed more than once is
 * fine: its days add up per window, and windows do not overlap); `prRepos`
 * the past year's PRs only, so "upstream" stays this year's; `starRepos`
 * the viewer's own public, non-fork repositories.
 */
export interface SummariseInput {
	viewer: {
		login?: string | null;
		contributionsCollection?: { contributionCalendar?: { weeks?: Week[] } | null } | null;
	} | null;
	earlierWeeks?: Week[];
	commitRepos: readonly Entry<CommitNode>[];
	prRepos: readonly Entry<PRNode>[];
	starRepos?: readonly { stargazerCount?: unknown }[];
	updated: string;
	dayCount: number;
}

export function summarise({ viewer, earlierWeeks = [], commitRepos, prRepos, starRepos = [], updated, dayCount }: SummariseInput) {
	const calendar = viewer?.contributionsCollection?.contributionCalendar ?? null;
	const login = viewer?.login ?? "tatimblin";
	const days = calendarDays([...earlierWeeks, ...(calendar?.weeks ?? [])], dayCount);
	// Only the calendar's days: a window's edges can reach a day past it.
	const first = days[0]?.[0] ?? "";
	const langs = Object.fromEntries(Object.entries(dayLanguages(commitRepos)).filter(([d]) => d >= first));
	const { repos, index } = projectTable(days, dayProjects(commitRepos));
	return {
		updated,
		username: login,
		stars: totalStars(starRepos),
		days: days.map(([date, n], i) => [date, n, index[i]]),
		repos,
		dayLanguages: langs,
		languageColors: languageColors(commitRepos, langs),
		upstream: upstreamPRs(prRepos, login),
	};
}
