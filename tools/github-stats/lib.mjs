/**
 * What the GitHub card publishes, decided from the GraphQL payload (pure: no
 * network, no clock; fetch.mjs does both and hands the pieces in here).
 *
 * github.json is committed to a PUBLIC repo and inlined into the page, and
 * many of the viewer's repositories are private, so this is the one place
 * that decides what leaves the API, and lib.test.mjs holds it:
 *
 *   - `dayLanguages` is date → {language: commits}. The repository a commit
 *     went to is used only to look up its primary language and is then
 *     dropped: NEVER a repository's name, owner, id or URL, public or not.
 *   - `languageColors` is language → linguist colour (GitHub's own), for the
 *     languages in `dayLanguages` only.
 *   - `upstream` is the viewer's pull requests to OTHER people's PUBLIC
 *     repositories ("upstream" open source): those are public on GitHub
 *     already. A private repository, or one the viewer owns, is never listed,
 *     whatever its visibility.
 *
 * Days are the calendar's days. GitHub reports a commit day as local midnight
 * in the viewer's time zone (08:00Z in winter, 07:00Z in summer, Pacific),
 * and a pull request at the moment it was opened, so both go through the
 * same local date: a PR opened at 21:30 Pacific (04:30Z the next day) rings
 * the day the calendar counted it on.
 */

/** The viewer's time zone, as GitHub keeps the calendar (and Hevy's card). */
export const TIME_ZONE = "America/Los_Angeles";

const LOCAL_DATE = new Intl.DateTimeFormat("en-CA", {
	timeZone: TIME_ZONE,
	year: "numeric",
	month: "2-digit",
	day: "2-digit",
});
/** An ISO instant → its YYYY-MM-DD in TIME_ZONE. */
export const localDate = (iso) => LOCAL_DATE.format(new Date(iso));

// GitHub's contributionLevel enum → 0–4 intensity buckets.
const LEVEL = {
	NONE: 0,
	FIRST_QUARTILE: 1,
	SECOND_QUARTILE: 2,
	THIRD_QUARTILE: 3,
	FOURTH_QUARTILE: 4,
};

const PR_STATE = { MERGED: "merged", CLOSED: "closed", OPEN: "open" };

/**
 * The calendar's trailing weeks, normalized to {date, count, level}, from one
 * or more windows' contributionCalendar weeks (a window is at most a year;
 * the card draws more than one). Days are merged by date, a later window's
 * winning where two overlap, and regrouped into Sunday-first weeks.
 */
export function calendarWeeks(rawWeeks, keep) {
	const byDate = new Map();
	for (const w of rawWeeks ?? [])
		for (const d of w?.contributionDays ?? [])
			if (d?.date)
				byDate.set(d.date, { date: d.date, count: d.contributionCount ?? 0, level: LEVEL[d.contributionLevel] ?? 0 });
	const weeks = [];
	for (const date of [...byDate.keys()].sort()) {
		const sunday = new Date(`${date}T00:00:00Z`).getUTCDay() === 0;
		if (sunday || !weeks.length) weeks.push({ days: [] });
		weeks.at(-1).days.push(byDate.get(date));
	}
	return weeks.slice(-keep);
}

/**
 * Commits per language per day, from commitContributionsByRepository's
 * entries ({repository: {primaryLanguage}, nodes: [{occurredAt, commitCount}]},
 * every page of nodes gathered). A repository with no primary language adds
 * nothing (its days read as activity without a language). Dates ascending;
 * each day's languages by name, so the file diffs quietly.
 */
export function dayLanguages(commitRepos) {
	const byDay = new Map();
	for (const entry of commitRepos ?? []) {
		const lang = entry?.repository?.primaryLanguage?.name;
		if (!lang) continue;
		for (const node of entry.nodes ?? []) {
			const n = Number(node?.commitCount) || 0;
			if (n <= 0 || !node.occurredAt) continue;
			const date = localDate(node.occurredAt);
			const day = byDay.get(date) ?? {};
			day[lang] = (day[lang] ?? 0) + n;
			byDay.set(date, day);
		}
	}
	return Object.fromEntries(
		[...byDay.keys()].sort().map((date) => {
			const day = byDay.get(date);
			return [date, Object.fromEntries(Object.keys(day).sort().map((k) => [k, day[k]]))];
		}),
	);
}

/** Linguist colour for each language that has a commit day. */
export function languageColors(commitRepos, days) {
	const used = new Set(Object.values(days).flatMap(Object.keys));
	const out = {};
	for (const entry of commitRepos ?? []) {
		const l = entry?.repository?.primaryLanguage;
		if (l?.name && used.has(l.name) && /^#[0-9a-f]{3,6}$/i.test(l.color ?? "")) out[l.name] = l.color.toLowerCase();
	}
	return Object.fromEntries(Object.keys(out).sort().map((k) => [k, out[k]]));
}

/**
 * Pull requests to someone else's public repository, oldest first, from
 * pullRequestContributionsByRepository. Anything private, or owned by the
 * viewer (`login`), is dropped before a single field of it is read.
 */
export function upstreamPRs(prRepos, login) {
	const out = [];
	for (const entry of prRepos ?? []) {
		const repo = entry?.repository;
		if (!repo || repo.isPrivate !== false) continue;
		const owner = repo.owner?.login;
		if (!owner || owner.toLowerCase() === String(login).toLowerCase()) continue;
		for (const node of entry.nodes ?? []) {
			const pr = node?.pullRequest;
			if (!pr?.url || !node.occurredAt) continue;
			out.push({
				date: localDate(node.occurredAt),
				repo: repo.nameWithOwner,
				number: pr.number,
				title: pr.title,
				url: pr.url,
				state: PR_STATE[pr.state] ?? "open",
			});
		}
	}
	return out.sort((a, b) => a.date.localeCompare(b.date) || a.url.localeCompare(b.url));
}

/**
 * github.json. `viewer` is the past year's payload; `earlierWeeks` the
 * calendar weeks of any windows before it (oldest first). `commitRepos` are
 * every window's commit days (any repository listed more than once is
 * fine: its days add up per window, and windows do not overlap); `prRepos`
 * the past year's PRs only, so "upstream" stays this year's (fetch.mjs).
 */
export function summarise({ viewer, earlierWeeks = [], commitRepos, prRepos, updated, weeksToKeep }) {
	const calendar = viewer?.contributionsCollection?.contributionCalendar ?? null;
	const login = viewer?.login ?? "tatimblin";
	const weeks = calendarWeeks([...earlierWeeks, ...(calendar?.weeks ?? [])], weeksToKeep);
	// Only the calendar's days: a window's edges can reach a day past it.
	const first = weeks[0]?.days[0]?.date ?? "";
	const days = Object.fromEntries(Object.entries(dayLanguages(commitRepos)).filter(([d]) => d >= first));
	return {
		updated,
		username: login,
		totalContributions: calendar?.totalContributions ?? 0,
		weeks,
		dayLanguages: days,
		languageColors: languageColors(commitRepos, days),
		upstream: upstreamPRs(prRepos, login),
	};
}
