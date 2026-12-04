import { readFileSync } from "node:fs";
import { calendarWeeks, dayLanguages, localDate, summarise, upstreamPRs } from "./lib.mjs";

/* Fixtures in the shapes of GitHub's GraphQL viewer.contributionsCollection,
   with every page of contributions gathered onto `nodes` (fetch.mjs gather). */
const ME = "me-the-viewer";
const commit = (occurredAt, commitCount) => ({ occurredAt, commitCount });
const commitRepos = [
	// The viewer's own private repository: its language may be published, never its name.
	{
		repository: { id: "R_secret", primaryLanguage: { name: "Rust", color: "#DEA584" } },
		nodes: [commit("2026-12-01T08:00:00Z", 3), commit("2026-12-02T08:00:00Z", 1)],
	},
	{
		repository: { id: "R_site", primaryLanguage: { name: "TypeScript", color: "#3178c6" } },
		nodes: [commit("2026-12-02T08:00:00Z", 5), commit("2026-07-04T07:00:00Z", 2)],
	},
	// No primary language: counted in the calendar, never as a language.
	{ repository: { id: "R_docs", primaryLanguage: null }, nodes: [commit("2026-12-03T08:00:00Z", 4)] },
];
const pr = (repo, isPrivate, owner, nodes) => ({
	repository: { id: `R_${repo}`, nameWithOwner: repo, isPrivate, owner: { login: owner } },
	nodes,
});
const prNode = (occurredAt, repo, number, state, title = "a change") => ({
	occurredAt,
	pullRequest: { number, title, url: `https://github.com/${repo}/pull/${number}`, state },
});
const prRepos = [
	pr("upstream-org/engine", false, "upstream-org", [prNode("2026-12-02T15:12:21Z", "upstream-org/engine", 71, "MERGED")]),
	// Opened 21:30 Pacific on the 16th: the calendar's day, not UTC's.
	pr("someone/lib", false, "someone", [prNode("2026-09-17T04:30:42Z", "someone/lib", 9, "CLOSED")]),
	pr("acme-private/internal-thing", true, "acme-private", [
		prNode("2026-11-01T18:00:00Z", "acme-private/internal-thing", 3, "MERGED", "secret plans"),
	]),
	pr(`${ME}/my-public-site`, false, ME, [prNode("2026-11-02T18:00:00Z", `${ME}/my-public-site`, 4, "MERGED", "own work")]),
	pr(`${ME.toUpperCase()}/shouty`, false, ME.toUpperCase(), [prNode("2026-11-03T18:00:00Z", `${ME}/shouty`, 5, "OPEN")]),
	pr(`${ME}/my-secret-app`, true, ME, [prNode("2026-11-04T18:00:00Z", `${ME}/my-secret-app`, 6, "OPEN")]),
];
const viewer = {
	login: ME,
	contributionsCollection: {
		contributionCalendar: {
			totalContributions: 15,
			weeks: [
				{
					contributionDays: [
						{ date: "2026-12-01", contributionCount: 3, contributionLevel: "FIRST_QUARTILE" },
						{ date: "2026-12-02", contributionCount: 8, contributionLevel: "FOURTH_QUARTILE" },
						{ date: "2026-12-03", contributionCount: 4, contributionLevel: "SECOND_QUARTILE" },
					],
				},
			],
		},
	},
};
const out = summarise({ viewer, commitRepos, prRepos, updated: "2026-12-04", weeksToKeep: 53 });

describe("days", () => {
	test("a commit day is GitHub's local midnight, a PR its opening moment, both on the Pacific calendar", () => {
		expect(localDate("2026-12-02T08:00:00Z")).toBe("2026-12-02");
		expect(localDate("2026-07-04T07:00:00Z")).toBe("2026-07-04");
		expect(localDate("2026-09-17T04:30:42Z")).toBe("2026-09-16");
	});

	test("commits per language per day, summed across repositories, dates ascending", () => {
		expect(dayLanguages(commitRepos)).toEqual({
			"2026-07-04": { TypeScript: 2 },
			"2026-12-01": { Rust: 3 },
			"2026-12-02": { Rust: 1, TypeScript: 5 },
		});
		// Published: only the calendar's days (the fixture's starts on 1 Dec).
		expect(Object.keys(out.dayLanguages)).toEqual(["2026-12-01", "2026-12-02"]);
	});

	test("each published language's linguist colour, lower-case, and no others", () => {
		expect(out.languageColors).toEqual({ Rust: "#dea584", TypeScript: "#3178c6" });
	});
});

describe("calendar", () => {
	const raw = (dates) => ({
		contributionDays: dates.map((date) => ({ date, contributionCount: 1, contributionLevel: "FIRST_QUARTILE" })),
	});

	test("two windows' weeks merge by date into Sunday-first weeks, the overlap once", () => {
		// 2026-11-29 is a Sunday. The earlier window ends mid-week, the later starts in that week.
		const weeks = calendarWeeks(
			[raw(["2026-11-27", "2026-11-28"]), raw(["2026-11-29", "2026-11-30"]), raw(["2026-11-30", "2026-12-01"])],
			10,
		);
		expect(weeks.map((w) => w.days.map((d) => d.date))).toEqual([
			["2026-11-27", "2026-11-28"],
			["2026-11-29", "2026-11-30", "2026-12-01"],
		]);
	});

	test("keeps the trailing weeks", () => {
		expect(calendarWeeks([raw(["2026-11-21", "2026-11-22", "2026-11-29"])], 1)).toEqual([
			{ days: [{ date: "2026-11-29", count: 1, level: 1 }] },
		]);
	});
});

describe("upstream", () => {
	test("only pull requests to someone else's public repository, oldest first", () => {
		expect(upstreamPRs(prRepos, ME)).toEqual([
			{
				date: "2026-09-16",
				repo: "someone/lib",
				number: 9,
				title: "a change",
				url: "https://github.com/someone/lib/pull/9",
				state: "closed",
			},
			{
				date: "2026-12-02",
				repo: "upstream-org/engine",
				number: 71,
				title: "a change",
				url: "https://github.com/upstream-org/engine/pull/71",
				state: "merged",
			},
		]);
	});

	test("a repository whose visibility is unknown is treated as private", () => {
		const unknown = [{ ...prRepos[0], repository: { ...prRepos[0].repository, isPrivate: undefined } }];
		expect(upstreamPRs(unknown, ME)).toEqual([]);
	});
});

/** Every string in a JSON value, keys included. */
const strings = (v) =>
	typeof v === "string"
		? [v]
		: Array.isArray(v)
			? v.flatMap(strings)
			: v && typeof v === "object"
				? Object.entries(v).flatMap(([k, x]) => [k, ...strings(x)])
				: [];

describe("privacy", () => {
	const json = JSON.stringify(out);

	test("publishes only the calendar, languages and upstream PRs", () => {
		expect(Object.keys(out)).toEqual([
			"updated",
			"username",
			"totalContributions",
			"weeks",
			"dayLanguages",
			"languageColors",
			"upstream",
		]);
		for (const u of out.upstream) expect(Object.keys(u)).toEqual(["date", "repo", "number", "title", "url", "state"]);
	});

	test("no private or own repository, by name, id, title or URL", () => {
		for (const leak of ["internal-thing", "acme-private", "secret plans", "my-public-site", "my-secret-app", "shouty", "own work", "R_"])
			expect(json).not.toContain(leak);
		// The viewer's login appears once, as the username, never in a repository path.
		expect(json.split(ME).length - 1).toBe(1);
	});

	test("the language map holds language names and counts, nothing else", () => {
		for (const day of Object.values(out.dayLanguages))
			for (const [k, v] of Object.entries(day)) {
				expect(Object.keys(out.languageColors)).toContain(k);
				expect(typeof v).toBe("number");
			}
	});
});

/* The committed file, held to the same rules: the nightly run's output is what
   ships, so a change to the query that let a repository through fails here
   before it reaches the site. */
describe("src/data/github.json", () => {
	const file = JSON.parse(readFileSync(new URL("../../src/data/github.json", import.meta.url), "utf8"));
	const login = String(file.username).toLowerCase();

	test("upstream lists only other people's repositories, as GitHub PR URLs", () => {
		for (const u of file.upstream ?? []) {
			expect(u.repo.split("/")[0].toLowerCase()).not.toBe(login);
			expect(u.url).toBe(`https://github.com/${u.repo}/pull/${u.number}`);
			expect(["merged", "closed", "open"]).toContain(u.state);
		}
	});

	test("no repository path anywhere but upstream's", () => {
		const allowed = new Set((file.upstream ?? []).flatMap((u) => [u.repo, u.url, u.title]));
		const rest = strings({ ...file, upstream: undefined }).filter((s) => !allowed.has(s));
		// A repository path (owner/name) or a github.com URL other than the profile's.
		for (const s of rest) {
			expect(s).not.toMatch(/^[\w.-]+\/[\w.-]+$/);
			expect(s).not.toMatch(/github\.com\//);
		}
		for (const [day, langs] of Object.entries(file.dayLanguages ?? {})) {
			expect(day).toMatch(/^\d{4}-\d\d-\d\d$/);
			for (const k of Object.keys(langs)) expect(file.languageColors).toHaveProperty(k);
		}
	});
});
