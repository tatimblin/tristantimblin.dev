import { describe, expect, test } from "bun:test";
import { localDate } from "@whois/domain/time";
import type { CommitNode, Entry, PRNode } from "./api";
import { calendarDays, type Day, dayLanguages, dayProjects, projectTable, summarise, totalStars, upstreamPRs } from "./summarise";

/* Fixtures in the shapes of GitHub's GraphQL viewer.contributionsCollection,
   with every page of contributions gathered onto `nodes` (data/src/github/api.ts gather). */
const ME = "me-the-viewer";
const commit = (occurredAt: string, commitCount: number): CommitNode => ({ occurredAt, commitCount });
const repo = (id: string, name: string, isPrivate: boolean, lang: { name: string; color: string } | null) => ({
	id,
	nameWithOwner: name,
	isPrivate,
	url: `https://github.com/${name}`,
	primaryLanguage: lang,
});
const commitRepos: Entry<CommitNode>[] = [
	// The viewer's own private repository: its language may be published, never its name.
	{
		repository: repo("R_secret", `${ME}/secret-engine`, true, { name: "Rust", color: "#DEA584" }),
		nodes: [commit("2026-12-01T08:00:00Z", 3), commit("2026-12-02T08:00:00Z", 1), commit("2026-12-03T08:00:00Z", 4)],
	},
	{
		repository: repo("R_site", `${ME}/public-site`, false, { name: "TypeScript", color: "#3178c6" }),
		nodes: [commit("2026-12-02T08:00:00Z", 5), commit("2026-07-04T07:00:00Z", 2), commit("2026-12-01T08:00:00Z", 1)],
	},
	// No primary language: counted in the calendar, never as a language; public, so a project.
	{ repository: repo("R_docs", "someone/docs", false, null), nodes: [commit("2026-12-03T08:00:00Z", 4)] },
];
const pr = (repo: string, isPrivate: boolean, owner: string, nodes: PRNode[]): Entry<PRNode> => ({
	repository: { id: `R_${repo}`, nameWithOwner: repo, isPrivate, owner: { login: owner } },
	nodes,
});
const prNode = (occurredAt: string, repo: string, number: number): PRNode => ({
	occurredAt,
	pullRequest: { number, url: `https://github.com/${repo}/pull/${number}` },
});
const prRepos: Entry<PRNode>[] = [
	pr("upstream-org/engine", false, "upstream-org", [prNode("2026-12-02T15:12:21Z", "upstream-org/engine", 71)]),
	// Opened 21:30 Pacific on the 16th: the calendar's day, not UTC's.
	pr("someone/lib", false, "someone", [prNode("2026-09-17T04:30:42Z", "someone/lib", 9)]),
	pr("acme-private/internal-thing", true, "acme-private", [prNode("2026-11-01T18:00:00Z", "acme-private/internal-thing", 3)]),
	pr(`${ME}/my-public-site`, false, ME, [prNode("2026-11-02T18:00:00Z", `${ME}/my-public-site`, 4)]),
	pr(`${ME.toUpperCase()}/shouty`, false, ME.toUpperCase(), [prNode("2026-11-03T18:00:00Z", `${ME}/shouty`, 5)]),
	pr(`${ME}/my-secret-app`, true, ME, [prNode("2026-11-04T18:00:00Z", `${ME}/my-secret-app`, 6)]),
];
const viewer = {
	login: ME,
	contributionsCollection: {
		contributionCalendar: {
			weeks: [
				{
					contributionDays: [
						{ date: "2026-12-01", contributionCount: 3 },
						{ date: "2026-12-02", contributionCount: 8 },
						{ date: "2026-12-03", contributionCount: 4 },
					],
				},
			],
		},
	},
};
// The viewer's own public repositories, as the stars query returns them (plus
// names, which it does not ask for, to show none would get through).
const starRepos = [
	{ nameWithOwner: `${ME}/starry-repo`, stargazerCount: 30 },
	{ nameWithOwner: `${ME}/quiet-repo`, stargazerCount: 0 },
	{ nameWithOwner: `${ME}/other-repo`, stargazerCount: 8 },
];
const out = summarise({ viewer, commitRepos, prRepos, starRepos, updated: "2026-12-04", dayCount: 3 });

describe("days", () => {
	test("a commit day is GitHub's local midnight, a PR its opening moment, both on the Pacific calendar", () => {
		expect(localDate(new Date("2026-12-02T08:00:00Z"))).toBe("2026-12-02");
		expect(localDate(new Date("2026-07-04T07:00:00Z"))).toBe("2026-07-04");
		expect(localDate(new Date("2026-09-17T04:30:42Z"))).toBe("2026-09-16");
	});

	test("commits per language per day, summed across repositories, dates ascending", () => {
		expect(dayLanguages(commitRepos)).toEqual({
			"2026-07-04": { TypeScript: 2 },
			"2026-12-01": { Rust: 3, TypeScript: 1 },
			"2026-12-02": { Rust: 1, TypeScript: 5 },
			"2026-12-03": { Rust: 4 },
		});
		// Published: only the calendar's days (the fixture's starts on 1 Dec).
		expect(Object.keys(out.dayLanguages)).toEqual(["2026-12-01", "2026-12-02", "2026-12-03"]);
	});

	test("each published language's linguist colour, lower-case, and no others", () => {
		expect(out.languageColors).toEqual({ Rust: "#dea584", TypeScript: "#3178c6" });
	});
});

describe("calendar", () => {
	const raw = (days: Day[]) => ({ contributionDays: days.map(([date, n]) => ({ date, contributionCount: n })) });

	test("two windows merge by date, the overlap once, the later window's count winning", () => {
		const days = calendarDays(
			[
				raw([["2026-11-28", 1], ["2026-11-29", 2]]),
				raw([["2026-11-29", 5], ["2026-11-30", 3]]),
			],
			3,
		);
		expect(days).toEqual([
			["2026-11-28", 1],
			["2026-11-29", 5],
			["2026-11-30", 3],
		]);
	});

	test("always exactly the count, ending on the newest: days before the data are 0", () => {
		expect(calendarDays([raw([["2026-11-29", 2], ["2026-11-30", 3]])], 4)).toEqual([
			["2026-11-27", 0],
			["2026-11-28", 0],
			["2026-11-29", 2],
			["2026-11-30", 3],
		]);
		expect(calendarDays([raw([["2026-11-29", 2], ["2026-11-30", 3]])], 1)).toEqual([["2026-11-30", 3]]);
	});
});

describe("projects", () => {
	const projects = dayProjects(commitRepos);

	test("a day's project is the repository with the most of its commits, if public", () => {
		expect(projects.get("2026-12-02")?.nameWithOwner).toBe(`${ME}/public-site`);
		expect(projects.get("2026-07-04")?.nameWithOwner).toBe(`${ME}/public-site`);
	});

	test("a private top repository makes the day null, even beside a smaller public one", () => {
		// 1 Dec: the private repo 3 commits, the public site 1.
		expect(projects.get("2026-12-01")).toBeNull();
	});

	test("a private repository tying the top makes the day null", () => {
		// 3 Dec: the private repo 4, someone/docs 4.
		expect(projects.get("2026-12-03")).toBeNull();
	});

	test("unknown visibility counts as private", () => {
		const unknown = [{ repository: { ...commitRepos[1]!.repository, isPrivate: undefined }, nodes: commitRepos[1]!.nodes }];
		expect(dayProjects(unknown).get("2026-12-02")).toBeNull();
	});

	test("published as a table of the public ones and an index a day, null for private or empty", () => {
		const days: Day[] = [["2026-12-01", 4], ["2026-12-02", 6], ["2026-12-03", 8], ["2026-12-04", 0]];
		expect(projectTable(days, projects)).toEqual({
			repos: [{ name: `${ME}/public-site`, url: `https://github.com/${ME}/public-site`, lang: "TypeScript" }],
			index: [null, 0, null, null],
		});
		expect(out.days.map((d) => d[2])).toEqual([null, 0, null]);
		expect(out.repos).toEqual([{ name: `${ME}/public-site`, url: `https://github.com/${ME}/public-site`, lang: "TypeScript" }]);
	});
});

describe("stars", () => {
	test("the viewer's own public repositories' stars, summed", () => {
		expect(out.stars).toBe(38);
		expect(totalStars([])).toBe(0);
		expect(totalStars([{ stargazerCount: -1 }, { stargazerCount: "x" }, null, { stargazerCount: 2 }])).toBe(2);
	});
});

describe("upstream", () => {
	test("only pull requests to someone else's public repository, oldest first", () => {
		expect(upstreamPRs(prRepos, ME)).toEqual([
			{
				date: "2026-09-16",
				repo: "someone/lib",
				number: 9,
				url: "https://github.com/someone/lib/pull/9",
			},
			{
				date: "2026-12-02",
				repo: "upstream-org/engine",
				number: 71,
				url: "https://github.com/upstream-org/engine/pull/71",
			},
		]);
	});

	test("a repository whose visibility is unknown is treated as private", () => {
		const unknown = [{ ...prRepos[0]!, repository: { ...prRepos[0]!.repository, isPrivate: undefined } }];
		expect(upstreamPRs(unknown, ME)).toEqual([]);
	});
});

describe("privacy", () => {
	const json = JSON.stringify(out);

	test("publishes only the calendar, languages and upstream PRs", () => {
		expect(Object.keys(out)).toEqual([
			"updated",
			"username",
			"stars",
			"days",
			"repos",
			"dayLanguages",
			"languageColors",
			"upstream",
		]);
		for (const u of out.upstream) expect(Object.keys(u)).toEqual(["date", "repo", "number", "url"]);
	});

	test("no private repository, by name, id or URL; no repository but a public project's or an upstream PR's", () => {
		for (const leak of [
			"secret-engine",
			"internal-thing",
			"acme-private",
			"my-public-site",
			"my-secret-app",
			"shouty",
			"R_",
			"starry-repo",
			"quiet-repo",
			"other-repo",
		])
			expect(json).not.toContain(leak);
		// The viewer's login: the username, and the public project's name and URL.
		expect(json.split(ME).length - 1).toBe(3);
	});

	test("the language map holds language names and counts, nothing else", () => {
		for (const day of Object.values(out.dayLanguages))
			for (const [k, v] of Object.entries(day)) {
				expect(Object.keys(out.languageColors)).toContain(k);
				expect(typeof v).toBe("number");
			}
	});
});
