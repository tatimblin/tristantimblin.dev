// The GitHub tools: narrow, capped reads for the chat and the MCP server.
// Public only: the calendar's counts (the card shows them, private ones
// included), languages, and PUBLIC repositories by name; a private one is
// never named (D1 doesn't hold its name).

import { localDate } from "../../../tools/github-stats/lib.mjs";
import type { DB } from "../db";
import { BadInput } from "../source";

const whole = (n: unknown, name: string, max: number, dflt: number) => {
	const v = n === undefined || n === "" ? dflt : Number(n);
	if (!Number.isInteger(v) || v < 1 || v > max) throw new BadInput(`${name} is a whole number from 1 to ${max}`);
	return v;
};

const dayBefore = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) - n * 864e5).toISOString().slice(0, 10);

const login = async (db: DB) =>
	(await db.prepare("SELECT value FROM github_state WHERE key = 'login'").first<{ value: string }>())?.value ?? "";

/** Contributions over the last `days` days (default 30, up to 730): the
 *  total, active days, the busiest day, and commits by language and by
 *  public project. */
export async function contributions(db: DB, input: { days?: unknown }) {
	const n = whole(input.days, "days", 730, 30);
	const last = await db.prepare("SELECT max(date) AS d FROM github_days").first<{ d: string | null }>();
	if (!last?.d) return { days: n, contributions: 0 };
	const from = dayBefore(last.d, n - 1);
	const cal = await db
		.prepare("SELECT date, count FROM github_days WHERE date >= ?1 ORDER BY count DESC, date DESC")
		.bind(from)
		.all<{ date: string; count: number }>();
	// Commit days sit at Pacific midnight: a day's margin, then the local date decides.
	const commits = await db
		.prepare(
			`SELECT c.occurred_at, c.commits, r.name, r.url, r.lang FROM github_commits c JOIN github_repos r ON r.key = c.repo
			 WHERE c.occurred_at >= ?1`,
		)
		.bind(Date.parse(`${from}T00:00:00Z`) / 1000 - 86400)
		.all<{ occurred_at: number; commits: number; name: string | null; url: string | null; lang: string | null }>();
	const langs = new Map<string, number>();
	const projects = new Map<string, { name: string; url: string | null; commits: number }>();
	let total = 0;
	for (const c of commits.results) {
		if (localDate(c.occurred_at * 1000) < from) continue;
		total += c.commits;
		if (c.lang) langs.set(c.lang, (langs.get(c.lang) ?? 0) + c.commits);
		if (c.name) {
			const p = projects.get(c.name) ?? { name: c.name, url: c.url, commits: 0 };
			p.commits += c.commits;
			projects.set(c.name, p);
		}
	}
	const top = cal.results[0];
	return {
		from,
		to: last.d,
		contributions: cal.results.reduce((s, d) => s + d.count, 0),
		activeDays: cal.results.filter((d) => d.count > 0).length,
		busiestDay: top && top.count > 0 ? { date: top.date, contributions: top.count } : null,
		commits: total,
		languages: [...langs].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([language, commits]) => ({ language, commits })),
		publicProjects: [...projects.values()].sort((a, b) => b.commits - a.commits).slice(0, 5),
	};
}

/** The current and longest runs of days with a contribution, over every
 *  day stored. Today with none yet doesn't break the current one. */
export async function streaks(db: DB) {
	const { results } = await db.prepare("SELECT date, count FROM github_days ORDER BY date").all<{ date: string; count: number }>();
	if (!results.length) return { days: 0 };
	let longest = { days: 0, from: "", to: "" };
	let run = { days: 0, from: "", to: "" };
	let prev = "";
	for (const d of results) {
		if (d.count > 0) {
			run = run.days && prev === dayBefore(d.date, 1) ? { ...run, days: run.days + 1, to: d.date } : { days: 1, from: d.date, to: d.date };
			if (run.days > longest.days) longest = run;
			prev = d.date;
		}
	}
	const last = results.at(-1)!;
	const live = run.days && (run.to === last.date || (run.to === dayBefore(last.date, 1) && last.count === 0));
	return {
		since: results[0]!.date,
		through: last.date,
		activeDays: results.filter((d) => d.count > 0).length,
		contributions: results.reduce((s, d) => s + d.count, 0),
		current: live ? run : { days: 0 },
		longest: longest.days ? longest : null,
	};
}

/** His own public, non-fork repositories by stars (default 5, up to 20),
 *  and the total. */
export async function stars(db: DB, input: { limit?: unknown }) {
	const limit = whole(input.limit, "limit", 20, 5);
	const total = await db.prepare("SELECT coalesce(sum(stars), 0) AS n, count(*) AS repos FROM github_stars").first<{ n: number; repos: number }>();
	const { results } = await db
		.prepare("SELECT name, url, lang AS language, stars FROM github_stars ORDER BY stars DESC, name LIMIT ?1")
		.bind(limit)
		.all<{ name: string; url: string; language: string | null; stars: number }>();
	return { stars: total?.n ?? 0, repos: total?.repos ?? 0, top: results };
}

/** Pull requests to other people's public repositories, newest first
 *  (default 10, up to 50). */
export async function upstream(db: DB, input: { limit?: unknown }) {
	const limit = whole(input.limit, "limit", 50, 10);
	const { results } = await db
		.prepare("SELECT repo, number, url, occurred_at FROM github_prs WHERE lower(owner) != lower(?1) ORDER BY occurred_at DESC LIMIT ?2")
		.bind(await login(db), limit)
		.all<{ repo: string; number: number; url: string; occurred_at: number }>();
	return { pullRequests: results.map((r) => ({ date: localDate(r.occurred_at * 1000), repo: r.repo, number: r.number, url: r.url })) };
}
