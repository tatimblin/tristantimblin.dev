// Tristan's GitHub contribution calendar (commits, pull requests, issues and
// reviews, private repositories counted but never named), one count a day,
// through the Data Worker's github tools (src/sources/github.ts). Six views,
// which the model asks as `stats(code)` (count, languages by total; days by
// day; trend by week) and `list(code)` (projects top, releases newest); a
// period is a count's span, and the other views' weeks (ROLLING).
//
// Each a card@1:
//   count      contributions, or days with any, this or last week or a rolling 7 or 30 days (a figure, counts.ts)
//   days       the last few calendar weeks day by day, busier days darker, and the streak (a grid, its stats beside it)
//   trend      contributions a week over the span, the busiest week (a figure beside a line)
//   projects   the public repositories committed to on the most days lately (rows)
//   languages  public repositories' commits by language: over the last 12 months a bar a month, stacked (a chart), else the top one's share (a figure)
//   releases   each public repository's latest GitHub release, or with a period every one in it, newest first (rows)
//
// The Data Worker's `contributions` sums the last N days through the last
// day stored, so a span that ends earlier is the difference of two sums.
// Projects, languages and releases are PUBLIC repositories only: the Data
// Worker never names (nor counts there) a private one.

import { card } from "@whois/chat-protocol/cards";
import type { CalendarCell } from "@whois/chat-protocol/cards/calendar";
import type { Frame } from "@whois/chat-protocol/parts/frame";
import { askedBy, defineCapability, none, VERB_INPUT, type None, type ToolContext, type VerbCall } from "../core/capability";
import type { GithubLanguages } from "@whois/domain/github";
import { addDays, daysBetween, mondayOf, periodRange, prevMonth, type Period as Shared } from "@whois/domain/time";
import { count, dates, shortDate } from "@whois/chat-protocol/format";
import { githubContributions, githubDays, githubLanguages, githubProjects, githubReleases, githubStreaks } from "../sources/github";
import { compared, countFacts, countModel, countText, countWidget, soFar, weekWords, type Counted, type Say } from "./counts";

type View = "count" | "days" | "trend" | "projects" | "languages" | "releases";

/** The weeks each view but count takes, and its default: releases has
 *  none, each project's latest whenever it was. */
const WEEKS_OF: Record<Exclude<View, "count">, { min: number; max: number; dflt: number | null }> = {
	days: { min: 2, max: 8, dflt: 4 },
	trend: { min: 4, max: 52, dflt: 52 },
	projects: { min: 1, max: 12, dflt: 2 },
	languages: { min: 1, max: 52, dflt: 52 },
	releases: { min: 1, max: 52, dflt: null },
};

/** The releases the view reads, the list's most; and the projects it shows,
 *  each one's latest, with no window. */
const RELEASES = 20;
const RELEASED = 5;

/** His GitHub profile: where the cards link. */
const PROFILE = "https://github.com/tatimblin";

type Measure = "contributions" | "days";

/** The shared periods a count answers. */
const PERIODS = ["this_week", "last_week", "last_7_days", "last_30_days"] as const satisfies readonly Shared[];
type Period = (typeof PERIODS)[number];

const SAY: Record<Measure, Say> = {
	contributions: { past: "made", perfect: "made", one: "contribution", other: "contributions" },
	days: { past: "was active on", perfect: "been active on", one: "day", other: "days" },
};

type CountResult = Counted & { view: "count"; measure: Measure; period: Period };

type Span = { contributions: number; active: number; busiest?: { date: string; contributions: number } | null };

/** The calendar from `from` through `last`, the last day stored. */
async function since(from: string, last: string, ctx: ToolContext): Promise<Span> {
	if (from > last) return { contributions: 0, active: 0, busiest: null };
	const { contributions, active, busiest } = await ctx.load(githubContributions, { days: daysBetween(from, last) + 1 });
	return { contributions, active, busiest };
}

/** The calendar from `from` to `to`: one sum when it runs to the last day
 *  stored (with the busiest day), else the difference of two. */
async function span(from: string, to: string, last: string, ctx: ToolContext): Promise<Span> {
	if (to >= last) return since(from, last, ctx);
	const [all, after] = await Promise.all([since(from, last, ctx), since(addDays(to, 1), last, ctx)]);
	return minus(all, after);
}

/** What's in `all` but not in `after`, its tail. */
const minus = (all: Span, after: Span): Span => ({ contributions: all.contributions - after.contributions, active: all.active - after.active });

async function code(measure: Measure, period: Period, ctx: ToolContext): Promise<Counted> {
	// The last day stored: a one-day read names it.
	const head = await ctx.load(githubContributions, { days: 1 });
	const last = head.through;
	if (!last) return none("My GitHub log is empty right now.", "No card: the Data Worker has no GitHub days stored.");
	const rolling = period === "last_7_days" || period === "last_30_days";
	const len = period === "last_30_days" ? 30 : 7;
	// A rolling span ends on the last whole day: today, if stored, has only
	// the nightly read's first hours.
	const end = last >= ctx.today ? addDays(ctx.today, -1) : last;
	const range = periodRange(period, ctx.today, { end });
	const from = range.from!;
	const to = range.to;
	if (from > last)
		return none(
			`My GitHub log runs through ${shortDate(last)}, so there's nothing in it for ${period === "this_week" ? "this week yet" : `the week of ${shortDate(from)}`}.`,
			"No card: the week has no days in the log yet.",
			[last, from],
		);
	const through = last < to ? last : to;
	// Not over while it runs to today: the nightly read has only its first hours.
	const partial = !rolling && (last < to || to >= ctx.today);
	// Like for like, for a rolling span: the same number of days just before.
	const [s, before] = await Promise.all([span(from, to, last, ctx), rolling ? span(addDays(from, -len), addDays(from, -1), last, ctx) : null]);
	const { label, lead } = rolling
		? { label: `the last ${len} days`, lead: `In the last ${len} days (${shortDate(from)} – ${shortDate(to)}),` }
		: weekWords(period, from, to, through, partial);
	const pick = (x: Span) => (measure === "days" ? x.active : x.contributions);
	const value = pick(s);
	const compare = before ? { label: `the ${len} days before`, value: pick(before), display: count(pick(before)), delta: value - pick(before) } : undefined;
	const items = [
		measure === "days" ? { label: "contributions", value: count(s.contributions) } : { label: "active days", value: count(s.active) },
		...(s.busiest ? [{ label: "busiest day", value: `${shortDate(s.busiest.date)} (${count(s.busiest.contributions)})` }] : []),
	];
	return {
		card: {
			metric: measure === "days" ? "active days" : "contributions",
			value,
			display: count(value),
			unit: measure === "days" ? { one: "active day", other: "active days" } : { one: "contribution", other: "contributions" },
			window: { label, from, to, through, rolling, partial },
			exact: true,
			...(compare ? { compare } : {}),
			items,
			href: "https://github.com/tatimblin",
		},
		lead,
		...(compare ? { more: compared(compare) } : {}),
		facts: [from, to, through, last, s.contributions, s.active, ...(s.busiest ? [s.busiest.date, s.busiest.contributions] : []), `${len} days`],
		note: [
			"GitHub's contribution calendar: commits, pull requests, issues and reviews, private repositories included: contributions, not just commits.",
			`The log is read once a day, early morning Pacific; its last day is ${last}${last === ctx.today ? ", which had barely begun" : ""}.`,
			...(rolling ? [`A rolling ${len} days ending on the last day stored, compared with the ${len} days before.`] : ["Calendar week, Monday to Sunday."]),
			...(partial ? [soFar("week")] : []),
		].join(" "),
	};
}

// THE OTHER VIEWS ----------------------------------------------------------------

/** What a view but count answers: the card, the template sentence, what the model reads, and the facts. */
type ViewResult = { view: Exclude<View, "count">; card: Frame; text: string; model: unknown; facts: (string | number)[] };
type Result = CountResult | ViewResult | (None & { view: Exclude<View, "count"> });

/** "last year", "last 2 weeks", "last week". */
const windowWords = (weeks: number) => (weeks === 52 ? "last year" : weeks === 1 ? "last week" : `last ${weeks} weeks`);
const plural = (n: number, one: string, other: string) => `${count(n)} ${n === 1 ? one : other}`;
/** A repository as the card names it: his own by its name, anyone else's as owner/name. */
const repoName = (name: string) => name.replace(/^tatimblin\//i, "");

/** Each count's strength by the quartiles of the counts given: the busiest
 *  quarter 1, then 2/3 and 1/3, the quietest 0 (drawn faintest, never
 *  blank); every count the same, all 1. */
export function quartileLevels(counts: number[]): (n: number) => number {
	const sorted = [...counts].sort((a, b) => a - b);
	if (!sorted.length || sorted[0] === sorted.at(-1)) return () => 1;
	const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)]!;
	const cuts = [at(0.25), at(0.5), at(0.75)];
	return (n) => Math.round((cuts.filter((c) => n > c).length / 3) * 100) / 100;
}

/** The last `weeks` calendar weeks day by day, busier days darker, and the
 *  live streak. Today is on once it has a contribution, else today; a past
 *  day with none is missed; a day not read yet is blank. */
async function days(weeks: number, ctx: ToolContext): Promise<ViewResult | None> {
	const monday = addDays(mondayOf(ctx.today), -7 * (weeks - 1));
	const sunday = addDays(mondayOf(ctx.today), 6);
	const [d, streaks] = await Promise.all([ctx.load(githubDays, { days: daysBetween(monday, ctx.today) + 1 }), ctx.load(githubStreaks, {})]);
	if (!d.through) return none("My GitHub log is empty right now.", "No card: the Data Worker has no GitHub days stored.");
	const through = d.through;
	const counts = new Map(d.days.filter((x) => x.date >= monday).map((x) => [x.date, x.count]));
	const level = quartileLevels([...counts.values()].filter((n) => n > 0));
	const cellOf = (date: string): CalendarCell => {
		const n = date <= through ? counts.get(date) : undefined;
		if (n) {
			const l = level(n);
			return l < 1 ? { state: "on", level: l } : { state: "on" };
		}
		if (date === ctx.today) return { state: "today" };
		if (date > ctx.today) return { state: "future" };
		return { state: n === 0 ? "miss" : "off" };
	};
	const rows = Array.from({ length: weeks }, (_, w) => {
		const start = addDays(monday, 7 * w);
		return { label: shortDate(start), cells: Array.from({ length: 7 }, (_, i) => cellOf(addDays(start, i))) };
	});
	// The days that could have had one: those read, today only once it has.
	const counted = [...counts].filter(([date, n]) => date < ctx.today || n > 0);
	const active = counted.filter(([, n]) => n > 0).length;
	const elapsed = counted.length;
	const total = counted.reduce((s, [, n]) => s + n, 0);
	const run = "through" in streaks.current ? streaks.current : null;
	const streak = run?.days ?? 0;
	const streakDisplay = plural(streak, "day", "days");
	return {
		view: "days",
		card: {
			name: "github",
			title: `GitHub · ${windowWords(weeks)}`,
			parts: [
				{
					type: "grid",
					source: "code",
					rows,
					legend: [
						{ state: "on", label: "committed" },
						{ state: "miss", label: "nothing" },
					],
				},
				{
					type: "figure",
					source: "code",
					stats: [
						{ label: "active days", value: `${count(active)} of ${count(elapsed)}` },
						{ label: "streak", value: streakDisplay },
					],
				},
			],
			caption: dates(monday, sunday),
		},
		text: `I've contributed on GitHub on ${count(active)} of the last ${count(elapsed)} days${run ? `, ${streakDisplay} in a row through ${shortDate(run.through)}` : ""}.`,
		model: {
			from: monday,
			to: sunday,
			through,
			activeDays: active,
			days: elapsed,
			contributions: total,
			streak: streaks.current,
			longestStreak: streaks.longest,
			weeks: rows.map((r, w) => ({ monday: addDays(monday, 7 * w), contributions: Array.from({ length: 7 }, (_, i) => counts.get(addDays(monday, 7 * w + i)) ?? null) })),
			note: `GitHub's contribution calendar, a calendar week a row (Monday first), private repositories counted. Busier days are darker (quartiles of the window's active days). The log is read once a day, early morning Pacific; its last day is ${through}${through === ctx.today ? ", which had barely begun" : ""}. streak: the current run of days with a contribution, over the whole log.`,
		},
		facts: [monday, sunday, through, shortDate(monday), shortDate(sunday), active, elapsed, total, streak, streakDisplay, `${weeks} weeks`, ...(run ? [run.from, run.through, shortDate(run.through)] : []), ...(streaks.longest ? [streaks.longest.days] : [])],
	};
}

/** Contributions a week over the last `weeks` weeks, each week seven days
 *  back from the last whole day (today has only the nightly read's first
 *  hours), and the busiest week. */
async function trend(weeks: number, ctx: ToolContext): Promise<ViewResult | None> {
	const d = await ctx.load(githubDays, { days: weeks * 7 + 1 });
	if (!d.through) return none("My GitHub log is empty right now.", "No card: the Data Worker has no GitHub days stored.");
	const whole = d.days.filter((x) => x.date < ctx.today).slice(-weeks * 7);
	const points = Array.from({ length: Math.floor(whole.length / 7) }, (_, w) => {
		const week = whole.slice(whole.length - 7 * (w + 1), whole.length - 7 * w);
		return { x: week[0]!.date, y: week.reduce((s, x) => s + x.count, 0) };
	}).reverse();
	const total = points.reduce((s, p) => s + p.y, 0);
	const words = windowWords(weeks);
	if (!points.length || !total) return none(`I haven't made any GitHub contributions in the ${words}.`, "No card: no contributions in the span.", [weeks]);
	// The busiest week: the latest of any tie.
	const busiest = points.reduce((b, p) => (p.y >= b.y ? p : b));
	const from = points[0]!.x;
	const to = whole.at(-1)!.date;
	const busiestDisplay = `${shortDate(busiest.x)} (${count(busiest.y)})`;
	return {
		view: "trend",
		card: {
			name: "github",
			title: `GitHub · ${words}`,
			parts: [
				{ type: "figure", source: "code", display: count(total), unit: "contributions", stats: [{ label: "busiest week", value: busiestDisplay }] },
				{ type: "chart", source: "code", series: [{ label: "a week", points }] },
			],
			caption: dates(from, to),
		},
		text: `I've made ${count(total)} GitHub contributions in the ${words}, the most in the week of ${shortDate(busiest.x)} (${count(busiest.y)}).`,
		model: {
			from,
			to,
			contributions: total,
			busiestWeek: { from: busiest.x, contributions: busiest.y },
			weeks: points.map((p) => ({ from: p.x, contributions: p.y })),
			note: "GitHub's contribution calendar, private repositories counted, a point a week: seven days each, back from the last whole day stored (today has only the nightly read's first hours). A week is named by its first day.",
		},
		facts: [from, to, shortDate(from), shortDate(to), total, count(total), busiest.x, shortDate(busiest.x), busiest.y, busiestDisplay, weeks, `${weeks} weeks`, ...points.map((p) => p.y)],
	};
}

/** The public repositories with commits on the most days over the last
 *  `weeks` weeks, each one's last day. A private one is never named. */
async function projects(weeks: number, ctx: ToolContext): Promise<ViewResult | None> {
	const p = await ctx.load(githubProjects, { days: weeks * 7, limit: 5 });
	const words = windowWords(weeks);
	if (!p.through) return none("My GitHub log is empty right now.", "No card: the Data Worker has no GitHub days stored.");
	if (!p.projects.length)
		return none(
			`I haven't committed to a public project in the ${words}.`,
			"No card: no commits to a public repository in the span. Private repositories are never named, so any work there doesn't show.",
			[weeks],
		);
	const top = p.projects[0]!;
	return {
		view: "projects",
		card: {
			name: "github",
			title: `GitHub · projects, ${words}`,
			parts: [{ type: "rows", source: "code", rows: p.projects.map((x) => ({ title: repoName(x.name), value: plural(x.days, "day", "days"), bar: Math.round((x.days / top.days) * 100) / 100, href: x.url })) }],
			caption: dates(p.from!, p.through),
		},
		text: `In the ${words}, I've committed to ${repoName(top.name)} on ${plural(top.days, "day", "days")}, the most of any public project.`,
		model: {
			from: p.from,
			through: p.through,
			projects: p.projects.map((x) => ({ name: repoName(x.name), url: x.url, days: x.days, commits: x.commits, last: x.last })),
			note: "Public repositories only, by days with a commit, then the latest: private ones are never named or counted here (say only that some work is private, if asked). days: days with a commit; last: the latest one.",
		},
		facts: [p.from!, p.through, shortDate(p.from!), shortDate(p.through), weeks, `${weeks} weeks`, ...p.projects.flatMap((x) => [x.name, repoName(x.name), x.days, plural(x.days, "day", "days"), x.commits, x.last, shortDate(x.last)])],
	};
}

/** The languages the stacked months tell apart; the rest are "other". */
const STACKED = 3;

/** Commits by language a calendar month, the last 12 through this one: null
 *  when the Data Worker sent no months, or there's one language, or none. */
function languageMonths(l: GithubLanguages, ctx: ToolContext): ViewResult | null {
	if (!l.months || !l.through) return null;
	const keys = [ctx.today.slice(0, 7)];
	while (keys.length < 12) keys.unshift(prevMonth(keys[0]!));
	const by = new Map(l.months.map((m) => [m.month, new Map(m.languages.map((x) => [x.language, x.commits]))]));
	const totals = new Map<string, number>();
	for (const k of keys) for (const [lang, n] of by.get(k) ?? []) totals.set(lang, (totals.get(lang) ?? 0) + n);
	const ranked = [...totals].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([lang]) => lang);
	if (ranked.length < 2) return null;
	const all = [...totals.values()].reduce((a, b) => a + b, 0);
	// Past the first few, one more keeps its name; several are "other".
	const rest = ranked.slice(STACKED);
	const groups = [...ranked.slice(0, STACKED).map((x) => ({ language: x, of: [x] })), ...(rest.length ? [{ language: rest.length === 1 ? rest[0]! : "other", of: rest }] : [])].map((g) => {
		const months = keys.map((k) => g.of.reduce((s, x) => s + (by.get(k)?.get(x) ?? 0), 0));
		const commits = months.reduce((a, b) => a + b, 0);
		const percent = Math.round((commits / all) * 100);
		return { language: g.language, months, commits, percent, display: percent ? `${percent}%` : "<1%" };
	});
	const words = "last 12 months";
	const [top, ...next] = groups;
	const said = next.filter((g) => g.language !== "other").slice(0, 2);
	const from = `${keys[0]}-01`;
	return {
		view: "languages",
		card: {
			name: "github",
			title: `GitHub · languages, ${words}`,
			parts: [{ type: "chart", source: "code", mode: "bars", stack: true, series: groups.map((g) => ({ label: g.language, sub: g.display, points: keys.map((k, i) => ({ x: `${k}-01`, y: g.months[i]! })) })) }],
			caption: "by commits, public repos",
		},
		text: `${top!.display} of my public commits in the ${words} were ${top!.language}, then ${said.map((g) => `${g.language} (${g.display})`).join(" and ")}.`,
		model: {
			from,
			through: l.through,
			commits: all,
			languages: groups.map((g) => ({ language: g.language, commits: g.commits, percent: g.percent })),
			months: keys.map((month, i) => ({ month, ...Object.fromEntries(groups.map((g) => [g.language, g.months[i]!])) })),
			note: `Commits to public repositories, each by its repository's main language (GitHub's), as a share of those with a language, over the last 12 calendar months, this one so far. months: commits by language.${rest.length > 1 ? ` other: ${rest.join(", ")}.` : ""} Private repositories are left out.`,
		},
		facts: [from, l.through, all, 12, words, ...keys.map((k) => `${k}-01`), ...rest, ...groups.flatMap((g) => [g.language, g.commits, g.percent, g.display, ...g.months])],
	};
}

/** Public repositories' commits by language: the year as a bar a month
 *  (languageMonths), else over the last `weeks` weeks the top one's share,
 *  and the next two's. */
async function languages(weeks: number, ctx: ToolContext): Promise<ViewResult | None> {
	// 366: all of the first of 12 calendar months, whatever today is.
	const year = weeks === WEEKS_OF.languages.dflt;
	const l = await ctx.load(githubLanguages, { days: year ? 366 : weeks * 7 });
	const months = year ? languageMonths(l, ctx) : null;
	if (months) return months;
	const words = windowWords(weeks);
	if (!l.through) return none("My GitHub log is empty right now.", "No card: the Data Worker has no GitHub days stored.");
	if (!l.commits || !l.languages.length) return none(`I haven't committed to a public project in the ${words}.`, "No card: no commits with a language to a public repository in the span.", [weeks]);
	const share = (n: number) => Math.round((n / l.commits) * 100);
	const [top, ...rest] = l.languages.map((x) => ({ ...x, percent: share(x.commits) }));
	const next = rest.slice(0, 2);
	return {
		view: "languages",
		card: {
			name: "github",
			title: `GitHub · languages, ${words}`,
			parts: [
				{
					type: "figure",
					source: "code",
					display: `${top!.percent}%`,
					value: top!.percent,
					unit: top!.language,
					stats: next.map((x) => ({ label: x.language, value: `${x.percent}%` })),
					note: "by commits, public repos",
					href: PROFILE,
				},
			],
		},
		text: `${top!.percent}% of my public commits in the ${words} were ${top!.language}${next.length ? `, then ${next.map((x) => `${x.language} (${x.percent}%)`).join(" and ")}` : ""}.`,
		model: {
			from: l.from,
			through: l.through,
			commits: l.commits,
			languages: [top!, ...rest],
			note: "Commits to public repositories, each by its repository's main language (GitHub's), as a share of those with a language. Private repositories are left out.",
		},
		facts: [l.from!, l.through, l.commits, weeks, `${weeks} weeks`, ...[top!, ...rest].flatMap((x) => [x.language, x.commits, x.percent, `${x.percent}%`])],
	};
}

/** His public repositories' GitHub releases, newest first: the latest of
 *  each project (RELEASED of them), or every one in the last `weeks` weeks. */
async function releases(weeks: number | null, ctx: ToolContext): Promise<ViewResult | None> {
	const r = await ctx.load(githubReleases, weeks === null ? { limit: RELEASES } : { days: weeks * 7, limit: RELEASES });
	const words = weeks === null ? null : windowWords(weeks);
	if (!r.releases.length)
		return words
			? none(`I haven't published a release in the ${words}.`, "No card: no release of a public repository in the span. Private repositories are never named, so a release there doesn't show.", [weeks!])
			: none("My GitHub release log is empty right now.", "No card: the Data Worker has no GitHub releases stored.");
	const top = r.releases[0]!;
	// With no window, a project once: the first of its releases, its latest.
	const shown = words ? r.releases : r.releases.filter((x, i, all) => all.findIndex((y) => y.repo === x.repo) === i).slice(0, RELEASED);
	// Every release in the window, not just those listed.
	const n = r.total;
	const said = (x: { name: string; version: string }) => `${x.name} ${x.version}`;
	return {
		view: "releases",
		card: {
			name: "github",
			title: words ? `GitHub · releases, ${words}` : "GitHub · releases",
			parts: [{ type: "rows", source: "code", rows: shown.map((x) => ({ title: x.name, detail: x.version, value: shortDate(x.date), href: x.url })) }],
			caption: words ? `${dates(r.from!, ctx.today)}${n > shown.length ? ` · latest ${count(shown.length)} of ${count(n)}` : ""}` : "latest from each project",
		},
		text: words
			? `I've published ${plural(n, "release", "releases")} in the ${words}, the latest ${said(top)} on ${shortDate(top.date)}.`
			: `My latest release is ${said(top)}, on ${shortDate(top.date)}.`,
		model: {
			...(r.from ? { from: r.from } : {}),
			total: n,
			listed: r.releases.length,
			releases: r.releases.map((x) => ({ date: x.date, repo: x.name, version: x.version, tag: x.tag, title: x.title, url: x.url, language: x.language, publishedAt: x.publishedAt })),
			note: `His own public repositories' GitHub releases, newest first${words ? `, over the ${words}` : `: the latest ${RELEASES}, whenever they were; the card shows only the latest of each project`}. One a repository a day: a repository that tags several crates at once lists its own. version: the tag without a crate prefix. total: every release in the span (every one stored, without a window); listed: how many are here. Private repositories never appear.`,
		},
		facts: [
			n,
			plural(n, "release", "releases"),
			r.releases.length,
			...(weeks ? [weeks, `${weeks} weeks`] : []),
			...(r.from ? [r.from, shortDate(r.from)] : []),
			...r.releases.flatMap((x) => [x.date, shortDate(x.date), x.name, x.version, x.tag, said(x), ...(x.title ? [x.title] : []), ...(x.language ? [x.language] : [])]),
		],
	};
}

/** The periods a view but count answers, as its weeks. A period that
 *  doesn't fit the view's weeks is its usual (null): the card says its span. */
const ROLLING: Record<string, number> = { last_7_days: 1, last_30_days: 4, this_year: 52 };

function weeksOf(view: Exclude<View, "count">, period: string | null | undefined): number | null {
	const w = period ? ROLLING[period] : undefined;
	return w && w >= WEEKS_OF[view].min && w <= WEEKS_OF[view].max ? w : null;
}

/** What a call asks: its view, a count's measure and span, the other
 *  views' weeks (null for the view's usual). */
type Ask = { view: View; measure: Measure; period: Period; weeks: number | null };

function askOf(q: VerbCall): Ask {
	const period = "period" in q ? (q.period ?? null) : null;
	const ask = (view: Exclude<View, "count">): Ask => ({ view, measure: "contributions", period: "this_week", weeks: weeksOf(view, period) });
	if (q.verb === "list") return ask(q.sort === "top" ? "projects" : "releases");
	if (q.verb !== "stats" || q.metric === "languages") return ask("languages");
	if (q.by === "total") return { view: "count", measure: q.metric === "active_days" ? "days" : "contributions", period: (period ?? "this_week") as Period, weeks: null };
	return ask(q.by === "day" ? "days" : "trend");
}

async function read(q: Ask, ctx: ToolContext): Promise<Result> {
	if (q.view === "count") return { view: "count", measure: q.measure, period: q.period, ...(await code(q.measure, q.period, ctx)) } as CountResult;
	if (q.view === "releases") return { view: q.view, ...(await releases(q.weeks, ctx)) } as Result;
	const weeks = q.weeks ?? WEEKS_OF[q.view].dflt!;
	const r = await (q.view === "days" ? days : q.view === "trend" ? trend : q.view === "projects" ? projects : languages)(weeks, ctx);
	return { view: q.view, ...r } as Result;
}

const isCount = (r: Result): r is CountResult => r.view === "count";

/** The questions it answers free, offered after each other. */
const QUESTIONS: { label: string; input: VerbCall }[] = [
	{ label: "how many GitHub contributions this week?", input: { verb: "stats", metric: "contributions", by: "total", period: "this_week" } },
	{ label: "have you been coding every day lately?", input: { verb: "stats", metric: "contributions", by: "day" } },
	{ label: "what have you been coding on lately?", input: { verb: "list", sort: "top" } },
	{ label: "what languages do you code in most?", input: { verb: "stats", metric: "languages", by: "total" } },
	{ label: "how much have you coded over the last year?", input: { verb: "stats", metric: "contributions", by: "week" } },
	{ label: "what have you shipped lately?", input: { verb: "list", sort: "newest" } },
	{ label: "any new releases?", input: { verb: "list", sort: "newest" } },
	{ label: "how many GitHub contributions in the last 30 days?", input: { verb: "stats", metric: "contributions", by: "total", period: "last_30_days" } },
	{ label: "how many days were you active on GitHub last week?", input: { verb: "stats", metric: "active_days", by: "total", period: "last_week" } },
];

export const codeCap = defineCapability({
	name: "code",
	topic: "how much he's been coding",
	tree: { name: "code", emoji: "💻", brief: "GitHub activity and projects", ask: "what have you been coding on lately?" },
	description:
		"How much Tristan has been coding and what he's shipped, from GitHub (his contribution calendar: commits, pull requests, issues, reviews; private repositories counted, never named): contributions or active days over a week, day by day with his streak, a week at a time over the year, the public projects he's been committing to, his languages, and his releases.",
	input: VERB_INPUT,
	tool: false,
	verbs: {
		stats: {
			answers:
				'GitHub contributions (private repositories counted) or active_days "total" over a week or 30 days (not this_year), with the busiest day; by day the calendar weeks day by day, how consistent, and his streak (no period: 4 weeks); contributions by week, the busiest week (no period: the last year); languages "total", his public commits by language (no period: the last 12 months, month by month). A period the view cannot span gives its usual',
			example: "how many GitHub contributions this week?",
			takes: { metric: ["contributions", "active_days", "languages"], by: ["total", "day", "week"], period: [...PERIODS, "this_year"] },
			usual: { period: "this_week" },
			check: ({ metric, by, period }) => {
				if (metric === "languages" && by !== "total") return `by: languages answers "total", not "${by}"`;
				if (metric === "active_days" && by === "week") return 'by: active_days answers "total", "day", not "week"';
				// A count spans a week or 30 days, never the year.
				if (metric !== "languages" && by === "total" && period && !(PERIODS as readonly string[]).includes(period))
					return `period: Invalid option: expected one of ${PERIODS.map((p) => `"${p}"`).join("|")}`;
				return undefined;
			},
		},
		list: {
			answers: "top: the public projects he's committed to on the most days lately (no period: 2 weeks; up to 4); newest: what he's shipped, his public projects' GitHub releases (no period: each project's latest, whenever; with one, every release in it)",
			example: "what have you shipped lately?",
			takes: { sort: ["top", "newest"], period: ["last_7_days", "last_30_days", "this_year"] },
		},
	},
	trust: "own",
	sources: [githubContributions, githubDays, githubStreaks, githubProjects, githubLanguages, githubReleases],
	run: (q, ctx) => read(askOf(q), ctx),
	toModel: (r) => (r ? (isCount(r) ? countModel(r) : "none" in r ? { view: r.view, card: null, note: r.note } : { view: r.view, ...(r.model as object) }) : null),
	facts: (r) => (r ? (isCount(r) ? countFacts(r) : r.facts) : []),
	toText: (r) => (r ? (isCount(r) ? countText(r, SAY[r.measure]) : r.text) : "I can't reach my GitHub log right now."),
	toWidget: (r) => {
		if (!r) return null;
		return isCount(r) ? countWidget(r) : card.make(r.card);
	},
	offers: (r) => ({ key: isCount(r) ? "total" : r.view }),
	suggestions: [{ id: "code.week", label: QUESTIONS[0]!.label, input: QUESTIONS[0]!.input }],
	templates: [{ id: "code.ask", parse: askedBy(QUESTIONS) }],
	// Stay on code: every question but the one just asked.
	followups: (input) => {
		const q = askOf(input);
		return QUESTIONS.filter((x) => {
			const a = askOf(x.input);
			return a.view !== q.view || (q.view === "count" && (a.measure !== q.measure || a.period !== q.period));
		});
	},
});
