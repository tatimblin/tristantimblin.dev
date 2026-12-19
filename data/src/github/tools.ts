// The GitHub tools: narrow, capped reads for the chat and the MCP server.
// Public only: the calendar's counts (the card shows them, private ones
// included), languages, and PUBLIC repositories by name; a private one is
// never named (D1 doesn't hold its name).

import { addDays, localDate } from "@whois/domain/time";
import type { DB } from "../db";
import { wholeNumber, type Ctx } from "../source";
import { version } from "./releases";

const dayBefore = (date: string, n: number) => addDays(date, -n);

const login = async (db: DB) =>
	(await db.prepare("SELECT value FROM github_state WHERE key = 'login'").first<{ value: string }>())?.value ?? "";

/** Commits a Pacific day from `from` on (a day's margin before it, as
 *  commit days sit at Pacific midnight, then the local date decides), with
 *  each repository's name, URL and language: name and URL null for a
 *  private one (D1 doesn't hold them). */
async function commitDays(db: DB, from: string) {
	const { results } = await db
		.prepare(
			`SELECT c.occurred_at, c.commits, r.name, r.url, r.private, r.lang FROM github_commits c JOIN github_repos r ON r.key = c.repo
			 WHERE c.occurred_at >= ?1`,
		)
		.bind(Date.parse(`${from}T00:00:00Z`) / 1000 - 86400)
		.all<{ occurred_at: number; commits: number; name: string | null; url: string | null; private: number; lang: string | null }>();
	return results.map((c) => ({ ...c, date: localDate(new Date(c.occurred_at * 1000)) })).filter((c) => c.date >= from);
}

/** A public repository, named: a private one (or one of unknown
 *  visibility) never is. */
const isPublic = (c: { name: string | null; url: string | null; private: number }): c is { name: string; url: string; private: 0 } => c.private === 0 && !!c.name && !!c.url;

/** The last day stored, or null. */
const lastDay = async (db: DB) => (await db.prepare("SELECT max(date) AS d FROM github_days").first<{ d: string | null }>())?.d ?? null;

/** Contributions over the last `days` days (default 30, up to 730): the
 *  total, active days, the busiest day, and commits by language and by
 *  public project. /ask reads this answer (@whois/domain/github). Nothing
 *  stored: the same keys, `from` and `through` null. */
export async function githubContributions(db: DB, input: { days?: unknown }) {
	const n = wholeNumber(input.days, "days", { max: 730, dflt: 30 });
	const last = await lastDay(db);
	if (!last) return { from: null, through: null, contributions: 0, active: 0, busiest: null, commits: 0, languages: [], projects: [] };
	const from = dayBefore(last, n - 1);
	const cal = await db
		.prepare("SELECT date, count FROM github_days WHERE date >= ?1 ORDER BY count DESC, date DESC")
		.bind(from)
		.all<{ date: string; count: number }>();
	const langs = new Map<string, number>();
	const projects = new Map<string, { name: string; url: string | null; commits: number }>();
	let total = 0;
	for (const c of await commitDays(db, from)) {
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
		through: last,
		contributions: cal.results.reduce((s, d) => s + d.count, 0),
		active: cal.results.filter((d) => d.count > 0).length,
		busiest: top && top.count > 0 ? { date: top.date, contributions: top.count } : null,
		commits: total,
		languages: [...langs].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([language, commits]) => ({ language, commits })),
		projects: [...projects.values()].sort((a, b) => b.commits - a.commits).slice(0, 5),
	};
}

/** The calendar day by day over the last `days` days (default 28, up to
 *  730) through the last day stored, oldest first: every day, a day not
 *  stored 0. The counts are the calendar's, private repositories included
 *  (the card shows them). Nothing stored: the same keys, `through` null. */
export async function githubDays(db: DB, input: { days?: unknown }) {
	const n = wholeNumber(input.days, "days", { max: 730, dflt: 28 });
	const last = await lastDay(db);
	if (!last) return { from: null, through: null, days: [] };
	const from = dayBefore(last, n - 1);
	const { results } = await db.prepare("SELECT date, count FROM github_days WHERE date >= ?1").bind(from).all<{ date: string; count: number }>();
	const counts = new Map(results.map((d) => [d.date, d.count]));
	return {
		from,
		through: last,
		days: Array.from({ length: n }, (_, i) => {
			const date = addDays(from, i);
			return { date, count: counts.get(date) ?? 0 };
		}),
	};
}

/** PUBLIC repositories with commits over the last `days` days (default 14,
 *  up to 730) through the last day stored, by days with a commit (then the
 *  latest, then commits; default 5, up to 10): each one's name, URL, days,
 *  commits and its last day. A private repository is never named nor
 *  counted here. Nothing stored: the same keys, `through` null. */
export async function githubProjects(db: DB, input: { days?: unknown; limit?: unknown }) {
	const n = wholeNumber(input.days, "days", { max: 730, dflt: 14 });
	const limit = wholeNumber(input.limit, "limit", { max: 10, dflt: 5 });
	const last = await lastDay(db);
	if (!last) return { from: null, through: null, projects: [] };
	const from = dayBefore(last, n - 1);
	const by = new Map<string, { name: string; url: string; days: Set<string>; commits: number }>();
	for (const c of await commitDays(db, from)) {
		if (!isPublic(c) || c.date > last) continue;
		const p = by.get(c.name) ?? { name: c.name, url: c.url, days: new Set<string>(), commits: 0 };
		p.days.add(c.date);
		p.commits += c.commits;
		by.set(c.name, p);
	}
	const projects = [...by.values()].map((p) => ({ name: p.name, url: p.url, days: p.days.size, commits: p.commits, last: [...p.days].sort().at(-1)! }));
	projects.sort((a, b) => b.days - a.days || b.last.localeCompare(a.last) || b.commits - a.commits || a.name.localeCompare(b.name));
	return { from, through: last, projects: projects.slice(0, limit) };
}

/** Commits by language to PUBLIC repositories over the last `days` days
 *  (default 365, up to 730) through the last day stored: `commits` those
 *  with a language, and the top five. Nothing stored: the same keys,
 *  `through` null. */
export async function githubLanguages(db: DB, input: { days?: unknown }) {
	const n = wholeNumber(input.days, "days", { max: 730, dflt: 365 });
	const last = await lastDay(db);
	if (!last) return { from: null, through: null, commits: 0, languages: [] };
	const from = dayBefore(last, n - 1);
	const langs = new Map<string, number>();
	for (const c of await commitDays(db, from)) if (isPublic(c) && c.lang && c.date <= last) langs.set(c.lang, (langs.get(c.lang) ?? 0) + c.commits);
	return {
		from,
		through: last,
		commits: [...langs.values()].reduce((a, b) => a + b, 0),
		languages: [...langs].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5).map(([language, commits]) => ({ language, commits })),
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

/** His public repositories' releases, newest first (default 10, up to 20),
 *  over the last `days` days (up to 366, through today) if given: each
 *  one's day, repository (owner/name and its name), tag, version (the tag
 *  without a crate prefix: "v0.15.2"), title, URL, language and when.
 *  One a repository a day (releases.ts). `from` the window's first day
 *  (null without one), `through` the newest release's day (null: none),
 *  `total` every release in the window (all of them without one), however
 *  many are listed. */
export async function githubReleases(db: DB, input: { limit?: unknown; days?: unknown }, ctx: Ctx) {
	const limit = wholeNumber(input.limit, "limit", { max: 20, dflt: 10 });
	const days = input.days === undefined || input.days === "" ? null : wholeNumber(input.days, "days", { max: 366, dflt: 30 });
	const from = days === null ? null : dayBefore(localDate(new Date(ctx.now * 1000)), days - 1);
	const { results } = await db
		.prepare("SELECT repo, day, tag, name, url, published_at, lang FROM github_releases WHERE ?1 IS NULL OR day >= ?1 ORDER BY published_at DESC, repo LIMIT ?2")
		.bind(from, limit)
		.all<{ repo: string; day: string; tag: string; name: string | null; url: string; published_at: number; lang: string | null }>();
	const total = (await db.prepare("SELECT count(*) AS n FROM github_releases WHERE ?1 IS NULL OR day >= ?1").bind(from).first<{ n: number }>())?.n ?? 0;
	return {
		from,
		through: results[0]?.day ?? null,
		total,
		releases: results.map((r) => ({
			date: r.day,
			repo: r.repo,
			name: r.repo.split("/").pop()!,
			tag: r.tag,
			version: version(r.tag),
			title: r.name,
			url: r.url,
			language: r.lang,
			publishedAt: new Date(r.published_at * 1000).toISOString(),
		})),
	};
}
