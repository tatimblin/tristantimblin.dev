// The GitHub tools: narrow, capped reads for the chat and the MCP server.
// Public only: the calendar's counts (the card shows them, private ones
// included), languages, and PUBLIC repositories by name; a private one is
// never named (D1 doesn't hold its name).

import { addDays, localDate } from "@whois/domain/time";
import type { DB } from "../db";
import { wholeNumber } from "../source";

const dayBefore = (date: string, n: number) => addDays(date, -n);

const login = async (db: DB) =>
	(await db.prepare("SELECT value FROM github_state WHERE key = 'login'").first<{ value: string }>())?.value ?? "";

/** Contributions over the last `days` days (default 30, up to 730): the
 *  total, active days, the busiest day, and commits by language and by
 *  public project. /ask reads this answer (@whois/domain/github). Nothing
 *  stored: the same keys, `from` and `through` null. */
export async function githubContributions(db: DB, input: { days?: unknown }) {
	const n = wholeNumber(input.days, "days", { max: 730, dflt: 30 });
	const last = await db.prepare("SELECT max(date) AS d FROM github_days").first<{ d: string | null }>();
	if (!last?.d) return { from: null, through: null, contributions: 0, active: 0, busiest: null, commits: 0, languages: [], projects: [] };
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
		if (localDate(new Date(c.occurred_at * 1000)) < from) continue;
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
		through: last.d,
		contributions: cal.results.reduce((s, d) => s + d.count, 0),
		active: cal.results.filter((d) => d.count > 0).length,
		busiest: top && top.count > 0 ? { date: top.date, contributions: top.count } : null,
		commits: total,
		languages: [...langs].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([language, commits]) => ({ language, commits })),
		projects: [...projects.values()].sort((a, b) => b.commits - a.commits).slice(0, 5),
	};
}

/** The current and longest runs of days with a contribution, over every
 *  day stored (`from` to `through`). Today with none yet doesn't break the
 *  current one. Nothing stored: the same keys, `through` null. */
export async function githubStreaks(db: DB) {
	const { results } = await db.prepare("SELECT date, count FROM github_days ORDER BY date").all<{ date: string; count: number }>();
	if (!results.length) return { from: null, through: null, active: 0, contributions: 0, current: { days: 0 }, longest: null };
	let longest = { days: 0, from: "", through: "" };
	let run = { days: 0, from: "", through: "" };
	let prev = "";
	for (const d of results) {
		if (d.count > 0) {
			run = run.days && prev === dayBefore(d.date, 1) ? { ...run, days: run.days + 1, through: d.date } : { days: 1, from: d.date, through: d.date };
			if (run.days > longest.days) longest = run;
			prev = d.date;
		}
	}
	const last = results.at(-1)!;
	const live = run.days && (run.through === last.date || (run.through === dayBefore(last.date, 1) && last.count === 0));
	return {
		from: results[0]!.date,
		through: last.date,
		active: results.filter((d) => d.count > 0).length,
		contributions: results.reduce((s, d) => s + d.count, 0),
		current: live ? run : { days: 0 },
		longest: longest.days ? longest : null,
	};
}

/** His own public, non-fork repositories by stars (default 5, up to 20),
 *  and the total. */
export async function githubStars(db: DB, input: { limit?: unknown }) {
	const limit = wholeNumber(input.limit, "limit", { max: 20, dflt: 5 });
	const total = await db.prepare("SELECT coalesce(sum(stars), 0) AS n, count(*) AS repos FROM github_stars").first<{ n: number; repos: number }>();
	const { results } = await db
		.prepare("SELECT name, url, lang AS language, stars FROM github_stars ORDER BY stars DESC, name LIMIT ?1")
		.bind(limit)
		.all<{ name: string; url: string; language: string | null; stars: number }>();
	return { stars: total?.n ?? 0, repos: total?.repos ?? 0, top: results };
}

/** Pull requests to other people's public repositories, newest first
 *  (default 10, up to 50). */
export async function githubUpstream(db: DB, input: { limit?: unknown }) {
	const limit = wholeNumber(input.limit, "limit", { max: 50, dflt: 10 });
	const { results } = await db
		.prepare("SELECT repo, number, url, occurred_at FROM github_prs WHERE lower(owner) != lower(?1) ORDER BY occurred_at DESC LIMIT ?2")
		.bind(await login(db), limit)
		.all<{ repo: string; number: number; url: string; occurred_at: number }>();
	return { pulls: results.map((r) => ({ date: localDate(new Date(r.occurred_at * 1000)), repo: r.repo, number: r.number, url: r.url })) };
}
