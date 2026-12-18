import { afterEach, describe, expect, mock, test } from "bun:test";
import { testDB } from "../db.test-helper";
import { BadInput, type Env } from "../source";
import { GithubContributions, GithubDays, GithubLanguages, GithubProjects, GithubStars, GithubStreaks, GithubUpstream } from "@whois/domain/github";
import { client } from "./api";
import { github } from "./index";
import { DAYS, snapshot } from "./read";
import { summarise } from "./summarise";
import { githubContributions, githubDays, githubLanguages, githubProjects, githubStars, githubStreaks, githubUpstream } from "./tools";

// The Worker entry imports cloudflare:workers, which bun doesn't have.
mock.module("cloudflare:workers", () => ({
	WorkerEntrypoint: class {
		ctx: unknown;
		env: unknown;
		constructor(ctx: unknown, env: unknown) {
			this.ctx = ctx;
			this.env = env;
		}
	},
}));
const { default: Data } = await import("../index");

// 2026-12-12 05:47 Pacific, around the morning run.
const NOW = Date.parse("2026-12-12T13:47:00Z") / 1000;
const ME = "me-the-viewer";
const STARTED = "2025-12-12T08:00:00Z";

/** Calendar weeks from `from` to `to` (inclusive), counts by `count`. */
function weeks(from: string, to: string, count: (date: string, i: number) => number) {
	const days = [];
	for (let t = Date.parse(`${from}T00:00:00Z`), i = 0; t <= Date.parse(`${to}T00:00:00Z`); t += 864e5, i++) {
		const date = new Date(t).toISOString().slice(0, 10);
		days.push({ date, contributionCount: count(date, i) });
	}
	const out = [];
	for (let i = 0; i < days.length; i += 7) out.push({ contributionDays: days.slice(i, i + 7) });
	return out;
}

const repo = (id: string, name: string, isPrivate: boolean | undefined, lang: { name: string; color: string } | null) => ({
	id,
	nameWithOwner: name,
	isPrivate,
	url: `https://github.com/${name}`,
	primaryLanguage: lang,
});
const RUST = { name: "Rust", color: "#DEA584" };
const TS = { name: "TypeScript", color: "#3178c6" };
const GO = { name: "Go", color: "#00ADD8" };
const c = (occurredAt: string, commitCount: number) => ({ occurredAt, commitCount });
const page = (nodes: unknown[], next: string | null = null) => ({ pageInfo: { hasNextPage: !!next, endCursor: next ?? "end" }, nodes });

/** The GraphQL API, as the fixtures hold it: the past year (paged once),
 *  the year before, and the stars (two pages). */
function fakeGitHub(opts: { empty?: boolean; drop?: boolean } = {}) {
	const calls: { query: string; variables: Record<string, unknown>; headers: Headers }[] = [];
	const pastYear = (after: string | null) => ({
		login: ME,
		contributionsCollection: {
			startedAt: STARTED,
			contributionCalendar: { weeks: weeks("2025-12-07", "2026-12-12", (d, i) => (opts.empty ? 0 : d === "2026-12-12" ? 0 : i % 6 === 5 ? 0 : (i % 4) + 1)) },
			commitContributionsByRepository: after
				? [{ repository: repo("R_site", `${ME}/public-site`, false, TS), contributions: page([c("2026-03-02T08:00:00Z", 2), c("2026-07-04T07:00:00Z", 2)]) }]
				: [
						// Private: its language may be published, never its name.
						{ repository: repo("R_secret", `${ME}/secret-engine`, true, RUST), contributions: page([c("2026-12-01T08:00:00Z", 3), c("2026-12-02T08:00:00Z", 1), c("2026-12-03T08:00:00Z", 4)]) },
						{
							repository: repo("R_site", `${ME}/public-site`, false, TS),
							contributions: page([c("2026-12-02T08:00:00Z", 5), c("2026-12-01T08:00:00Z", 3), ...(opts.drop ? [] : [c("2026-11-20T08:00:00Z", 2)])], "c100"),
						},
						// No language: a project, never a language.
						{ repository: repo("R_docs", "someone/docs", false, null), contributions: page([c("2026-12-03T08:00:00Z", 4), c("2026-12-04T08:00:00Z", 1)]) },
						// Visibility unknown counts as private.
						{ repository: repo("R_unknown", "corp/hidden", undefined, GO), contributions: page([c("2026-12-04T08:00:00Z", 1)]) },
					],
			pullRequestContributionsByRepository: after
				? []
				: [
						{ repository: { id: "P1", nameWithOwner: "corp/private-thing", isPrivate: true, owner: { login: "corp" } }, contributions: page([{ occurredAt: "2026-06-01T17:00:00Z", pullRequest: { number: 1, url: "https://github.com/corp/private-thing/pull/1" } }]) },
						{ repository: { id: "P2", nameWithOwner: `${ME}/public-site`, isPrivate: false, owner: { login: ME } }, contributions: page([{ occurredAt: "2026-06-02T17:00:00Z", pullRequest: { number: 2, url: `https://github.com/${ME}/public-site/pull/2` } }]) },
						{ repository: { id: "P3", nameWithOwner: "oss/lib", isPrivate: false, owner: { login: "oss" } }, contributions: page([{ occurredAt: "2026-06-04T04:30:00Z", pullRequest: { number: 77, url: "https://github.com/oss/lib/pull/77" } }]) },
					],
		},
	});
	const yearBefore = () => ({
		login: ME,
		contributionsCollection: {
			startedAt: "2024-12-12T08:00:00Z",
			contributionCalendar: { weeks: weeks("2024-12-08", "2025-12-11", (_, i) => (i % 9 === 0 ? 2 : 0)) },
			commitContributionsByRepository: [
				// A day just before the window's start: still the card's.
				{ repository: repo("R_old", `${ME}/old-go`, false, GO), contributions: page([c("2024-12-11T08:00:00Z", 2), c("2025-05-05T07:00:00Z", 6)]) },
				{ repository: repo("R_site", `${ME}/public-site`, false, TS), contributions: page([c("2025-05-05T07:00:00Z", 6)]) },
			],
			pullRequestContributionsByRepository: [],
		},
	});
	const starPages = [
		{ pageInfo: { hasNextPage: true, endCursor: "s1" }, nodes: [{ nameWithOwner: `${ME}/public-site`, url: `https://github.com/${ME}/public-site`, primaryLanguage: TS, stargazerCount: 30 }] },
		{ pageInfo: { hasNextPage: false, endCursor: null }, nodes: [{ nameWithOwner: `${ME}/old-go`, url: `https://github.com/${ME}/old-go`, primaryLanguage: GO, stargazerCount: 8 }] },
	];
	const fetcher = (async (_url: string, init: RequestInit) => {
		const { query, variables } = JSON.parse(String(init.body));
		calls.push({ query, variables, headers: new Headers(init.headers) });
		const viewer = query.includes("repositories(")
			? { repositories: starPages[variables.after ? 1 : 0] }
			: query.includes("(from:")
				? yearBefore()
				: pastYear(variables.after);
		return Response.json({ data: { viewer } });
	}) as unknown as typeof fetch;
	return { fetcher, calls };
}

const realFetch = globalThis.fetch;
afterEach(() => {
	globalThis.fetch = realFetch;
});

async function runOnce(db: ReturnType<typeof testDB>, opts: Parameters<typeof fakeGitHub>[0] = {}) {
	const gh = fakeGitHub(opts);
	globalThis.fetch = gh.fetcher;
	const r = await github.collect({ DB: db, GITHUB_TOKEN: "t" }, NOW);
	return { ...r, calls: gh.calls };
}

describe("collect", () => {
	test("the snapshot is summarise() of what the API gave", async () => {
		const g = await client("t", fakeGitHub().fetcher).gather();
		const expected = summarise({ ...g, updated: "2026-12-12", dayCount: DAYS });
		const db = testDB();
		const r = await runOnce(db);
		expect(await snapshot(db, NOW)).toEqual(expected);
		expect(r.note).toBe("5 requests");
		// Sanity: the fixtures reach every rule.
		expect(expected.days).toHaveLength(DAYS);
		expect(expected.stars).toBe(38);
		expect(expected.upstream).toEqual([{ date: "2026-06-03", repo: "oss/lib", number: 77, url: "https://github.com/oss/lib/pull/77" }]);
		expect(expected.dayLanguages["2024-12-11"]).toEqual({ Go: 2 });
		expect(Object.keys(expected.languageColors)).toEqual(["Go", "Rust", "TypeScript"]);
	});

	test("sends a user-agent and the token", async () => {
		const db = testDB();
		const { calls } = await runOnce(db);
		expect(calls[0]!.headers.get("user-agent")).toBeTruthy();
		expect(calls[0]!.headers.get("authorization")).toBe("bearer t");
		// The past year, its second page, the year before, two pages of stars.
		expect(calls.map((c) => (c.query.includes("repositories(") ? "stars" : c.query.includes("(from:") ? "before" : "year"))).toEqual(["year", "before", "year", "stars", "stars"]);
	});

	test("a rerun replaces the window: idempotent, and dropped commits go", async () => {
		const db = testDB();
		await runOnce(db);
		const first = await snapshot(db, NOW);
		await runOnce(db);
		expect(await snapshot(db, NOW)).toEqual(first);
		await runOnce(db, { drop: true });
		const after = (await snapshot(db, NOW)) as { dayLanguages: Record<string, unknown> };
		expect(after.dayLanguages["2026-11-20"]).toBeUndefined();
		expect((first as typeof after).dayLanguages["2026-11-20"]).toEqual({ TypeScript: 2 });
	});

	test("an empty calendar fails the run and writes nothing", async () => {
		const db = testDB();
		await expect(runOnce(db, { empty: true })).rejects.toThrow(/calendar is empty/);
		expect(db.sqlite.query("SELECT count(*) AS n FROM github_days").get()).toEqual({ n: 0 });
	});

	test("no token, no run", async () => {
		await expect(github.collect({ DB: testDB() }, NOW)).rejects.toThrow(/GITHUB_TOKEN/);
	});
});

describe("privacy", () => {
	test("never stores a private repository's name, nor its pull requests", async () => {
		const db = testDB();
		await runOnce(db);
		const dump = JSON.stringify(
			["github_days", "github_repos", "github_commits", "github_prs", "github_stars", "github_state"].map((t) => db.sqlite.query(`SELECT * FROM ${t}`).all()),
		);
		for (const secret of ["secret-engine", "R_secret", "corp/hidden", "private-thing"]) expect(dump).not.toContain(secret);
		expect(db.sqlite.query("SELECT count(*) AS n FROM github_repos WHERE private = 1 AND name IS NULL AND url IS NULL").get()).toEqual({ n: 2 });
	});

	test("no tool names a private repository", async () => {
		const db = testDB();
		await runOnce(db);
		const out = JSON.stringify(await Promise.all(Object.values(github.tools).map((t) => t(db, { days: "730", limit: "50" }, { now: NOW }, { DB: db }))));
		for (const secret of ["secret-engine", "R_secret", "corp/hidden", "private-thing"]) expect(out).not.toContain(secret);
	});
});

describe("tools", () => {
	test("contributions over a window", async () => {
		const db = testDB();
		await runOnce(db);
		const r = await githubContributions(db, { days: "10" });
		expect(r.from).toBe("2026-12-03");
		expect(r.through).toBe("2026-12-12");
		expect(r.commits).toBe(10);
		expect(r.languages).toEqual([
			{ language: "Rust", commits: 4 },
			{ language: "Go", commits: 1 },
		]);
		// Public projects only: the private and unknown ones are never named.
		expect(r.projects).toEqual([{ name: "someone/docs", url: "https://github.com/someone/docs", commits: 5 }]);
		expect((await githubContributions(db, {})).from).toBe("2026-11-13");
	});

	test("days: every day, oldest first, through the last stored", async () => {
		const db = testDB();
		await runOnce(db);
		const r = await githubDays(db, { days: "7" });
		expect(r.from).toBe("2026-12-06");
		expect(r.through).toBe("2026-12-12");
		expect(r.days.map((d) => d.date)).toEqual(["2026-12-06", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12"]);
		// Today, barely begun: none yet.
		expect(r.days.at(-1)).toEqual({ date: "2026-12-12", count: 0 });
		expect(r.days.reduce((s, d) => s + d.count, 0)).toBe((await githubContributions(db, { days: "7" })).contributions);
		expect((await githubDays(db, {})).days).toHaveLength(28);
	});

	test("projects: public repositories by days with a commit, each one's last day", async () => {
		const db = testDB();
		await runOnce(db);
		// Dec 1, 2 and 3: public-site on two days, docs on two (the later last), the private ones never.
		expect(await githubProjects(db, { days: "12" })).toEqual({
			from: "2026-12-01",
			through: "2026-12-12",
			projects: [
				{ name: "someone/docs", url: "https://github.com/someone/docs", days: 2, commits: 5, last: "2026-12-04" },
				{ name: `${ME}/public-site`, url: `https://github.com/${ME}/public-site`, days: 2, commits: 8, last: "2026-12-02" },
			],
		});
		expect((await githubProjects(db, { days: "12", limit: "1" })).projects.map((p) => p.name)).toEqual(["someone/docs"]);
		expect((await githubProjects(db, {})).from).toBe("2026-11-29");
	});

	test("languages: public repositories' commits by language; a private one's never counted", async () => {
		const db = testDB();
		await runOnce(db);
		// Rust and Go are only private (or unknown) here; docs has no language.
		expect(await githubLanguages(db, { days: "12" })).toEqual({ from: "2026-12-01", through: "2026-12-12", commits: 8, languages: [{ language: "TypeScript", commits: 8 }] });
		const year = await githubLanguages(db, {});
		expect(year.from).toBe("2025-12-13");
		expect(year.languages).toEqual([{ language: "TypeScript", commits: 14 }]);
		expect((await githubLanguages(db, { days: "730" })).languages).toEqual([
			{ language: "TypeScript", commits: 20 },
			{ language: "Go", commits: 6 },
		]);
	});

	test("streaks", async () => {
		const db = testDB();
		await runOnce(db);
		const r = GithubStreaks.parse(await githubStreaks(db));
		expect(r.from).toBe("2024-12-08");
		expect(r.through).toBe("2026-12-12");
		// Today has none yet; the run through yesterday still counts.
		expect(r.current).toMatchObject({ through: "2026-12-11" });
		expect(r.current.days).toBeGreaterThan(0);
		expect(r.longest?.days).toBe(5);
	});

	test("stars and upstream", async () => {
		const db = testDB();
		await runOnce(db);
		expect(await githubStars(db, { limit: "1" })).toEqual({ stars: 38, repos: 2, top: [{ name: `${ME}/public-site`, url: `https://github.com/${ME}/public-site`, language: "TypeScript", stars: 30 }] });
		expect(await githubUpstream(db, {})).toEqual({ pulls: [{ date: "2026-06-03", repo: "oss/lib", number: 77, url: "https://github.com/oss/lib/pull/77" }] });
	});

	test("bad inputs", async () => {
		const db = testDB();
		for (const days of ["0", "abc", "1.5", -3]) await expect(githubContributions(db, { days })).rejects.toBeInstanceOf(BadInput);
		await expect(githubUpstream(db, { limit: "x" })).rejects.toBeInstanceOf(BadInput);
		for (const days of ["0", "abc"]) {
			await expect(githubDays(db, { days })).rejects.toBeInstanceOf(BadInput);
			await expect(githubProjects(db, { days })).rejects.toBeInstanceOf(BadInput);
			await expect(githubLanguages(db, { days })).rejects.toBeInstanceOf(BadInput);
		}
		await expect(githubProjects(db, { limit: "x" })).rejects.toBeInstanceOf(BadInput);
		// Too many is clamped, not refused; "" is the default.
		await runOnce(db);
		expect(await githubContributions(db, { days: "731" })).toEqual(await githubContributions(db, { days: "730" }));
		expect(await githubContributions(db, { days: "" })).toEqual(await githubContributions(db, { days: "30" }));
	});

	test("nothing stored: the same keys, through null", async () => {
		const db = testDB();
		expect(await githubStreaks(db)).toEqual({ from: null, through: null, active: 0, contributions: 0, current: { days: 0 }, longest: null });
		expect(await githubStars(db, {})).toEqual({ stars: 0, repos: 0, top: [] });
		expect(await githubUpstream(db, {})).toEqual({ pulls: [] });
		expect(await githubContributions(db, {})).toEqual({ from: null, through: null, contributions: 0, active: 0, busiest: null, commits: 0, languages: [], projects: [] });
		expect(await githubDays(db, {})).toEqual({ from: null, through: null, days: [] });
		expect(await githubProjects(db, {})).toEqual({ from: null, through: null, projects: [] });
		expect(await githubLanguages(db, {})).toEqual({ from: null, through: null, commits: 0, languages: [] });
	});
});

describe("the Worker", () => {
	test("the tools are reachable by name over GET and RPC", async () => {
		const db = testDB();
		await runOnce(db);
		const worker = new Data({} as never, { DB: db } as Env);
		expect(await (await worker.fetch(new Request("https://d/v1/github/contributions?days=10"))).json()).toEqual(await githubContributions(db, { days: 10 }));
		expect(await worker.call("github", "streaks")).toEqual(await githubStreaks(db));
		expect(await worker.call("github", "days", { days: 7 })).toEqual(await githubDays(db, { days: 7 }));
		expect(await worker.call("github", "projects", { days: 12, limit: 1 })).toEqual(await githubProjects(db, { days: 12, limit: 1 }));
		expect(await worker.call("github", "languages", { days: 12 })).toEqual(await githubLanguages(db, { days: 12 }));
		expect(await worker.call("github", "stars", { limit: 1 })).toEqual(await githubStars(db, { limit: 1 }));
		expect(await worker.call("github", "upstream", { limit: 1 })).toEqual(await githubUpstream(db, { limit: 1 }));
		expect((await worker.fetch(new Request("https://d/v1/github/contributions?days=nope"))).status).toBe(400);
	});
});

describe("contract", () => {
	test("every answer, full and empty, parses with its @whois/domain/github schema", async () => {
		const full = testDB();
		await runOnce(full);
		for (const db of [full, testDB()]) {
			for (const days of ["730", "1"]) {
				const c = await githubContributions(db, { days });
				expect(GithubContributions.parse(c)).toEqual(c);
			}
			GithubStreaks.parse(await githubStreaks(db));
			for (const days of ["730", "1"]) {
				const d = await githubDays(db, { days });
				expect(GithubDays.parse(d)).toEqual(d);
				const p = await githubProjects(db, { days, limit: "10" });
				expect(GithubProjects.parse(p)).toEqual(p);
				const l = await githubLanguages(db, { days });
				expect(GithubLanguages.parse(l)).toEqual(l);
			}
			GithubStars.parse(await githubStars(db, { limit: "20" }));
			GithubUpstream.parse(await githubUpstream(db, {}));
		}
	});
});
