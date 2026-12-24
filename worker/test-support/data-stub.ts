// A stand-in Data Worker for tests and the evals' stub (worker/evals/stub.ts):
// the same `call(source, tool, input)` as data/src/index.ts, answering with
// made-up but self-consistent data relative to a given today, in the shapes
// the real tools return (src/sources/<source>.ts check them). Never the network.
//
// The made-up life: gym on Tuesday (push), Wednesday (pull), Thursday
// (shoulders and abs) and Saturday (legs), each saved by the next day; code
// on weekdays, more on Monday, and nothing on weekends (to three public
// repositories, GH_REPOS), and a release now and then (GH_RELEASES); a 2.5-mile, 15-minute
// Bay Wheels ride every Monday, Wednesday and Friday since the ride log began
// on Sep 1, 2026; three films seen at AMC lately (the oldest with no poster
// or IMDb id), Dune: Part Two twice and Avatar: The Way of Water once before
// them, among others (AMC_EARLIER, past the usual three), and one booked six days ahead; a listening history from Mar 2, 2025
// (MUSIC_SINCE), so this year is whole, last year is in part and 2009
// isn't there at all; site visitors counted from Jul 30, 2026 (PV_SINCE),
// the most on Mondays, through yesterday; three softball seasons on Volo
// (VOLO_SEASONS).

import { addDays, mondayOf } from "@whois/domain/time";
import { titleKey, titleMatch } from "@whois/domain/amc-rules";
import { isPlanned } from "@whois/domain/hevy";
import { FIGURE_GROUPS, heatLevel, layerOpacity } from "@whois/domain/hevy-figure";
import { bikeBest, bikeMonths, bikeTotals, bikeWeek, parseRides, type LogDay } from "@whois/domain/bike-rules";
import { memoryLoader, type DataService, type Load } from "../src/core/source";
import { ridesResult } from "../src/capabilities/rides";
import { CURSIVE } from "./cursive-stub";

const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();

/** Tools by "source.tool". */
type Tool = (input: Record<string, unknown>, today: string) => unknown;

/** Days he trains in the stand-in: Tue, Wed, Thu, Sat. */
const TRAINS = new Set([2, 3, 4, 6]);
/** The stand-in's lifts by training weekday: Tuesday push, Wednesday pull,
 *  Thursday shoulders and abs, Saturday legs. Each lift: its Hevy title,
 *  groups, work sets, and (weighted ones) the first week's estimated max
 *  in lb; `main` lifts are done every week, the rest every other. */
type StubLift = { name: string; primary: string; secondary: string[]; sets: number; max?: number; main?: boolean };
const LIFTS: Record<number, StubLift[]> = {
	2: [
		{ name: "Bench Press (Barbell)", primary: "chest", secondary: ["triceps", "shoulders"], sets: 4, max: 195, main: true },
		{ name: "Incline Bench Press (Dumbbell)", primary: "chest", secondary: ["shoulders", "triceps"], sets: 3, max: 140 },
		{ name: "Triceps Pushdown", primary: "triceps", secondary: [], sets: 3, max: 90 },
	],
	3: [
		{ name: "Lat Pulldown (Cable)", primary: "lats", secondary: ["biceps"], sets: 4, max: 150 },
		{ name: "Bent Over Row (Barbell)", primary: "upper_back", secondary: ["lats", "biceps"], sets: 4, max: 165 },
		{ name: "Bicep Curl (Dumbbell)", primary: "biceps", secondary: [], sets: 3, max: 45 },
	],
	4: [
		{ name: "Overhead Press (Barbell)", primary: "shoulders", secondary: ["triceps"], sets: 4, max: 115, main: true },
		{ name: "Lateral Raise (Dumbbell)", primary: "shoulders", secondary: [], sets: 3, max: 30 },
		{ name: "Crunch", primary: "abdominals", secondary: [], sets: 3 },
	],
	6: [
		{ name: "Squat (Barbell)", primary: "quadriceps", secondary: ["glutes", "hamstrings"], sets: 4, max: 245, main: true },
		{ name: "Deadlift (Barbell)", primary: "hamstrings", secondary: ["glutes", "lower_back"], sets: 3, max: 315, main: true },
		{ name: "Leg Press (Machine)", primary: "quadriceps", secondary: ["glutes"], sets: 3, max: 400 },
		{ name: "Standing Calf Raise (Machine)", primary: "calves", secondary: [], sets: 3, max: 200 },
	],
};

/** The stand-in's training days, newest first, from yesterday back to `since` (sessions are all saved by then). */
const trainedDays = (today: string, since: string) => {
	const out: string[] = [];
	for (let d = addDays(today, -1); d >= since; d = addDays(d, -1)) if (TRAINS.has(weekday(d))) out.push(d);
	return out;
};

/** A day's work sets by group: primary in full, secondaries half. */
function dayGroups(day: string) {
	const sets = new Map<string, { sets: number; primary: boolean }>();
	for (const l of LIFTS[weekday(day)] ?? []) {
		for (const [g, n, primary] of [[l.primary, l.sets, true] as const, ...l.secondary.map((g) => [g, l.sets / 2, false] as const)]) {
			const x = sets.get(g) ?? { sets: 0, primary: false };
			x.sets += n;
			x.primary ||= primary;
			sets.set(g, x);
		}
	}
	return [...sets].sort((a, b) => b[1].sets - a[1].sets || a[0].localeCompare(b[0]));
}

/** Each training weekday's workout title. */
const TITLES: Record<number, string> = { 2: "Push day", 3: "Pull day", 4: "Shoulders and abs", 6: "Leg day" };

/** hevy `session({ ago, weekday? })`: the `ago`th training day back from
 *  yesterday (on `weekday` if given); never live. The newest Saturday's set
 *  a new squat best (lately's record). */
function hevySession(today: string, ago: number, wd: number | null) {
	const days = trainedDays(today, addDays(today, -7 * 12));
	const day = (wd === null ? days : days.filter((d) => weekday(d) === wd))[ago];
	if (!day) return { session: null };
	const lifts = LIFTS[weekday(day)]!;
	return {
		session: {
			day,
			title: TITLES[weekday(day)]!,
			endedMinutesAgo: null,
			minutes: 62,
			exercises: lifts.length,
			workSets: lifts.reduce((s, l) => s + l.sets, 0),
			// Each weighted set at two thirds of the lift's max, for 8.
			volume: lifts.reduce((s, l) => s + (l.max ? l.sets * Math.round((l.max * 2) / 3) * 8 : 0), 0),
			groups: dayGroups(day).map(([group, g]) => ({ group, sets: g.sets, role: g.primary ? ("primary" as const) : ("secondary" as const) })),
			lifts: lifts.map((l) => ({ name: l.name, sets: l.sets })),
			best: day === days.find((d) => weekday(d) === 6) ? { name: "Squat (Barbell)", max: 275, previous: 270 } : null,
		},
	};
}

/** hevy `lately({ weeks })`: the figure by the homepage's heat (3-day
 *  half-life, three steps), the weeks day by day through this Sunday,
 *  planned days hit through yesterday, and whole weeks on plan (never: the
 *  stand-in skips Fridays). */
function hevyLately(today: string, weeks: number) {
	const heat = new Map<string, number>();
	for (const day of trainedDays(today, addDays(today, -20))) {
		const ago = (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / 864e5;
		for (const [group, g] of dayGroups(day)) heat.set(group, (heat.get(group) ?? 0) + g.sets * 0.5 ** (ago / 3));
	}
	const first = addDays(mondayOf(today), -(weeks - 1) * 7);
	const days = Array.from({ length: weeks * 7 }, (_, i) => {
		const day = addDays(first, i);
		return { day, planned: isPlanned(day), trained: day < today && TRAINS.has(weekday(day)) };
	});
	const counted = days.filter((d) => d.planned && d.day < today);
	return {
		through: today,
		weeks,
		groups: [...heat]
			.filter(([g]) => FIGURE_GROUPS.includes(g))
			.sort((a, b) => b[1] - a[1])
			.map(([group, h]) => ({ group, level: layerOpacity(heatLevel(h)) }))
			.filter((g) => g.level > 0),
		days,
		plannedDays: counted.length,
		plannedDaysHit: counted.filter((d) => d.trained).length,
		weeksOnPlan: 0,
		// The newest Saturday's squat, 5 lb over the best before it (progress's top squat).
		record: { name: "Squat (Barbell)", max: 275, previous: 270, day: trainedDays(today, addDays(today, -13)).find((d) => weekday(d) === 6)! },
	};
}

/** hevy `muscles({ days })`: work sets by group through yesterday. */
function hevyMuscles(today: string, days: number) {
	const through = addDays(today, -1);
	const from = addDays(through, -(days - 1));
	const sets = new Map<string, number>();
	for (const day of trainedDays(today, from)) for (const [group, g] of dayGroups(day)) sets.set(group, (sets.get(group) ?? 0) + g.sets);
	const total = [...sets.values()].reduce((a, b) => a + b, 0);
	return { from, through, groups: [...sets].map(([group, n]) => ({ group, sets: n, percent: Math.round((n / total) * 100) })) };
}

/** hevy `progress`: each weighted lift's weekly max, up 5 lb every 4 weeks;
 *  its best set the heaviest week's, for 6. Through yesterday. */
function hevyProgress(today: string, i: Record<string, unknown>) {
	const n = Number(i.weeks ?? 26);
	const limit = Number(i.limit ?? 4);
	const through = addDays(today, -1);
	const from = addDays(mondayOf(through), -(n - 1) * 7);
	const all = Object.entries(LIFTS).flatMap(([wd, ls]) => ls.filter((l) => l.max).map((l) => ({ ...l, wd: Number(wd) })));
	const exercises = all
		.map((l) => {
			const weeks: { from: string; max: number }[] = [];
			for (let k = 0; k < n; k++) {
				const monday = addDays(from, k * 7);
				const day = addDays(monday, (l.wd + 6) % 7);
				if (day > through || (!l.main && k % 2)) continue;
				weeks.push({ from: monday, max: l.max! + 5 * Math.floor(k / 4) });
			}
			const top = weeks.reduce((a, b) => (b.max > a.max ? b : a), weeks[0]!);
			return {
				name: l.name,
				primary: l.primary,
				secondary: l.secondary,
				unit: "lb" as const,
				weeks,
				best: { weight: Math.round(top.max / 1.2), reps: 6, day: addDays(top.from, (l.wd + 6) % 7) },
				gain: weeks.at(-1)!.max - weeks[0]!.max,
			};
		})
		.filter((e) => e.weeks.length)
		.sort((a, b) => b.weeks.length - a.weeks.length || a.name.localeCompare(b.name));
	// As data/src/hevy/tools.ts: the title, with or without its "(…)", else
	// the first with the name's words; "ohp" spelled out.
	const asked = typeof i.exercise === "string" ? i.exercise.trim().toLowerCase() : "";
	if (!asked) return { from, through, exercises: exercises.slice(0, limit) };
	const want = asked === "ohp" ? "overhead press" : asked;
	const bare = (t: string) => t.toLowerCase().replace(/\s*\(.*\)$/, "");
	const one = exercises.find((e) => [e.name.toLowerCase(), bare(e.name)].includes(want)) ?? exercises.find((e) => bare(want).split(/\s+/).every((w) => new RegExp(`\\b${w}\\b`).test(e.name.toLowerCase())));
	return one ? { from, through, exercises: [one] } : { from, through, exercises: [], unknown: String(i.exercise).trim() };
}

/** Contributions on a day in the stand-in: weekdays only, by weekday
 *  (Mon 5, Tue 3, Wed 4, Thu 2, Fri 1). */
const CODES = [0, 5, 3, 4, 2, 1, 0];

/** github `contributions({ days })`, through today (the nightly read). */
function githubContributions(today: string, n: number) {
	const days = Array.from({ length: n }, (_, k) => addDays(today, -k));
	const cal = days.map((date) => ({ date, count: CODES[weekday(date)]! })).sort((a, b) => b.count - a.count || b.date.localeCompare(a.date));
	const top = cal[0]!;
	return {
		from: days.at(-1)!,
		through: today,
		contributions: cal.reduce((s, d) => s + d.count, 0),
		active: cal.filter((d) => d.count > 0).length,
		busiest: top.count > 0 ? { date: top.date, contributions: top.count } : null,
		commits: 0,
		languages: [],
		projects: [],
	};
}

/** github `days({ days })`: every day, oldest first, through today (the nightly read). */
function githubDays(today: string, n: number) {
	const from = addDays(today, -(n - 1));
	return { from, through: today, days: Array.from({ length: n }, (_, i) => ({ date: addDays(from, i), count: CODES[weekday(addDays(from, i))]! })) };
}

/** The stand-in's calendar starts here. */
const GH_SINCE = "2025-01-06";

/** github `streaks()`: runs of weekdays, as data/src/github/tools.ts
 *  finds them (today with none yet doesn't break the current one). */
function githubStreaks(today: string) {
	let longest = { days: 0, from: "", through: "" };
	let run = { days: 0, from: "", through: "" };
	let active = 0;
	let contributions = 0;
	for (let d = GH_SINCE; d <= today; d = addDays(d, 1)) {
		const n = CODES[weekday(d)]!;
		contributions += n;
		if (!n) continue;
		active++;
		run = run.days && run.through === addDays(d, -1) ? { ...run, days: run.days + 1, through: d } : { days: 1, from: d, through: d };
		if (run.days > longest.days) longest = run;
	}
	const live = run.through === today || (run.through === addDays(today, -1) && !CODES[weekday(today)]);
	return { from: GH_SINCE, through: today, active, contributions, current: live ? run : { days: 0 }, longest };
}

/** The stand-in's public repositories by weekday (a commit a contribution):
 *  the site Monday and Wednesday, sub-human Tuesday and Thursday, dotgrid
 *  Friday. */
const GH_REPOS: Record<number, { name: string; language: string }> = {
	1: { name: "tatimblin/tristantimblin.dev", language: "TypeScript" },
	2: { name: "tatimblin/sub-human", language: "Shell" },
	3: { name: "tatimblin/tristantimblin.dev", language: "TypeScript" },
	4: { name: "tatimblin/sub-human", language: "Shell" },
	5: { name: "tatimblin/dotgrid", language: "JavaScript" },
};

/** Each day with a commit in the last `n` days through today, and its repository. */
const ghCommitDays = (today: string, n: number) =>
	Array.from({ length: n }, (_, k) => addDays(today, -k))
		.filter((d) => GH_REPOS[weekday(d)])
		.map((date) => ({ date, commits: CODES[weekday(date)]!, ...GH_REPOS[weekday(date)]! }));

/** github `projects({ days, limit })`: by days with a commit, then the latest. */
function githubProjects(today: string, n: number, limit: number) {
	const by = new Map<string, { name: string; url: string; days: number; commits: number; last: string }>();
	for (const c of ghCommitDays(today, n)) {
		const p = by.get(c.name) ?? { name: c.name, url: `https://github.com/${c.name}`, days: 0, commits: 0, last: c.date };
		p.days++;
		p.commits += c.commits;
		if (c.date > p.last) p.last = c.date;
		by.set(c.name, p);
	}
	const projects = [...by.values()].sort((a, b) => b.days - a.days || b.last.localeCompare(a.last) || b.commits - a.commits);
	return { from: addDays(today, -(n - 1)), through: today, projects: projects.slice(0, limit) };
}

/** github `languages({ days })`. */
function githubLanguages(today: string, n: number) {
	const by = new Map<string, number>();
	const months = new Map<string, Map<string, number>>();
	for (const c of ghCommitDays(today, n)) {
		by.set(c.language, (by.get(c.language) ?? 0) + c.commits);
		const month = months.get(c.date.slice(0, 7)) ?? new Map<string, number>();
		months.set(c.date.slice(0, 7), month.set(c.language, (month.get(c.language) ?? 0) + c.commits));
	}
	return {
		from: addDays(today, -(n - 1)),
		through: today,
		commits: [...by.values()].reduce((a, b) => a + b, 0),
		languages: [...by].sort((a, b) => b[1] - a[1]).map(([language, commits]) => ({ language, commits })),
		months: [...months].sort(([a], [b]) => a.localeCompare(b)).map(([month, m]) => ({ month, languages: [...m].sort((a, b) => b[1] - a[1]).map(([language, commits]) => ({ language, commits })) })),
	};
}

/** The stand-in's releases, days before today and the hour (UTC) each was
 *  published: dotgrid 3 days back, sub-human 9, sonos-sdk 20 (its own tag
 *  kept over sonos-api's, as data/src/github/releases.ts keeps it) and
 *  dotgrid again 40. */
const GH_RELEASES = [
	{ ago: 3, hour: 19, repo: "tatimblin/dotgrid", tag: "v0.1.6", title: "v0.1.6", language: "JavaScript" },
	{ ago: 9, hour: 22, repo: "tatimblin/sub-human", tag: "v0.8.0", title: "0.8.0: the row is a group chat", language: "Shell" },
	{ ago: 20, hour: 18, repo: "tatimblin/sonos-sdk", tag: "sonos-sdk-v0.15.2", title: null, language: "Rust" },
	{ ago: 40, hour: 17, repo: "tatimblin/dotgrid", tag: "v0.1.5", title: null, language: "JavaScript" },
];

/** github `releases({ limit, days })`: newest first. */
function githubReleases(today: string, limit: number, days: number | null) {
	const from = days === null ? null : addDays(today, -(days - 1));
	const all = GH_RELEASES.map((r) => {
		const date = addDays(today, -r.ago);
		return {
			date,
			repo: r.repo,
			name: r.repo.split("/")[1]!,
			tag: r.tag,
			version: r.tag.replace(/^sonos-sdk-/, ""),
			title: r.title,
			url: `https://github.com/${r.repo}/releases/tag/${r.tag}`,
			language: r.language,
			publishedAt: `${date}T${String(r.hour).padStart(2, "0")}:00:00.000Z`,
		};
	})
		.filter((r) => from === null || r.date >= from);
	const releases = all.slice(0, limit);
	return { from, through: releases[0]?.date ?? null, total: all.length, releases };
}

/** Site visitors a day by weekday (Sun–Sat), counted from PV_SINCE. */
const VISITS = [2, 9, 6, 5, 6, 4, 3];
const PV_SINCE = "2026-07-30";

/** pageviews `trend`, as data/src/pageviews/tools.ts answers it: through
 *  yesterday, the last `days` days or all of them, by day, week or month. */
function pageviewsTrend(today: string, input: Record<string, unknown>) {
	const until = addDays(today, -1);
	const all = input.days === "all";
	const days = all ? Math.round((Date.parse(until) - Date.parse(PV_SINCE)) / 864e5) + 1 : Math.min(Number(input.days ?? 30), 366);
	const by = String(input.by ?? (days > 90 ? "week" : "day"));
	const from = all ? PV_SINCE : addDays(until, -(days - 1));
	const rows: { date: string; visitors: number }[] = [];
	for (let d = from; d <= until; d = addDays(d, 1)) if (d >= PV_SINCE) rows.push({ date: d, visitors: VISITS[weekday(d)]! });
	const total = rows.reduce((t, r) => t + r.visitors, 0);
	if (by === "day") return { days, by, from, through: until, total, series: rows };
	const buckets = new Map<string, number>();
	for (const r of rows) {
		const back = Math.floor((Date.parse(until) - Date.parse(r.date)) / (7 * 864e5));
		const key = by === "month" ? r.date.slice(0, 7) : addDays(until, -(back * 7 + 6));
		buckets.set(key, (buckets.get(key) ?? 0) + r.visitors);
	}
	return { days, by, from, through: until, total, series: [...buckets].map(([k, visitors]) => (by === "month" ? { month: k, visitors } : { week: k, visitors })) };
}

/** pageviews `top`: the stand-in's most-read posts and demos by window. */
const TOP: Record<string, { path: string; reads: number }[]> = {
	"7d": [
		{ path: "/txt/subhumans/", reads: 4 },
		{ path: "/txt/why-i-joined-fisker/", reads: 3 },
	],
	"30d": [
		{ path: "/txt/why-i-joined-fisker/", reads: 12 },
		{ path: "/txt/subhumans/", reads: 10 },
		{ path: "/demo/trie-autocomplete/", reads: 7 },
	],
	all: [
		{ path: "/txt/no-honey-we-have-a-dashboard-at-home/", reads: 30 },
		{ path: "/txt/why-i-joined-fisker/", reads: 22 },
		{ path: "/txt/subhumans/", reads: 16 },
		{ path: "/demo/trie-autocomplete/", reads: 7 },
	],
};
function pageviewsTop(today: string, input: Record<string, unknown>) {
	const window = String(input.window ?? "30d");
	const until = addDays(today, -1);
	const pages = (TOP[window] ?? TOP["30d"]!).slice(0, Number(input.limit ?? 5));
	const span = { "7d": 7, "30d": 30, "90d": 90, "365d": 365 }[window];
	return { window, kind: input.kind ?? "all", from: span ? addDays(until, -(span - 1)) : PV_SINCE, through: until, pages };
}

/** Days he rides in the stand-in: Mon, Wed, Fri. The log's first day. */
const RIDES = new Set([1, 3, 5]);
const LOG_SINCE = "2026-09-01";

/** The stand-in's ride log: a row a day from LOG_SINCE through today (the
 *  job writes the day's row in the morning, UTC), with 40 rides from before
 *  it in the first row. */
function rideLog(today: string): LogDay[] {
	const rows: LogDay[] = [];
	let rides = 40;
	for (let d = LOG_SINCE; d <= today; d = addDays(d, 1)) {
		if (d > LOG_SINCE && RIDES.has(weekday(d))) rides++;
		rows.push({ date: d, rides, miles: rides * 2.5, seconds: rides * 900 });
	}
	return rows;
}

/** The bike tools, by the rules the Data Worker's run (@whois/domain/bike-rules). */
const bikeTools = (rows: (today: string) => LogDay[]): Record<string, Tool> => ({
	"bike.totals": (_, today) => bikeTotals(rows(today)),
	"bike.months": (i, today) => bikeMonths(rows(today), Math.min(Number(i.months ?? 12), 36)),
	"bike.week": (i, today) => bikeWeek(rows(today), Number(i.ago ?? 0)),
	"bike.best": (i, today) => bikeBest(rows(today), String(i.month ?? "all")),
});

/** The rides tool's result over a ride log, as the capability builds it
 *  from the bike tools: a test's fixture, the evals' expected figures. */
export function ridesOf(rows: LogDay[], args: { month?: string; best?: string } = {}) {
	const { month, best } = args;
	return ridesResult(bikeTotals(rows), bikeWeek(rows, 0), {
		...(month ? { month: bikeMonths(rows, 36).series.find((m) => m.month === month) ?? { month, known: false as const } } : {}),
		...(best ? { best: bikeBest(rows, best) } : {}),
	});
}

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** A film as the amc tools answer it, `ago` days before today (negative: ahead). */
const amcFilm = (today: string, ago: number, name: string, genre: string, imdb: string | null, poster: string | null) => {
	const date = addDays(today, -ago);
	return { name, date, day: DAYS[weekday(date)]!, genre, imdb, poster };
};

/** The films seen, newest first, with the theatre `recent` also answers. */
const amcSeen = (today: string) =>
	[
		amcFilm(today, 4, "Hamnet", "Drama", "tt14905854", "https://image.tmdb.org/t/p/w185/stub-hamnet.jpg"),
		amcFilm(today, 11, "Wake Up Dead Man", "Thriller", "tt14364480", "https://image.tmdb.org/t/p/w185/stub-wake-up-dead-man.jpg"),
		amcFilm(today, 25, "A Film Nobody Indexed", "Other", null, null),
	].map((f) => ({ ...f, theatre: "AMC Metreon 16" }));

/** Films seen before the recent three, oldest first. */
const AMC_EARLIER: { name: string; date: string; day: string; genre: string; imdb: string; poster: string | null }[] = [
	{ name: "Spider-Man: No Way Home", date: "2021-12-18", day: "Saturday", genre: "Action", imdb: "tt10872600", poster: null },
	{ name: "Avatar: The Way of Water", date: "2022-12-17", day: "Saturday", genre: "Sci-Fi", imdb: "tt1630029", poster: "https://image.tmdb.org/t/p/w185/stub-avatar-2.jpg" },
	{ name: "Spider-Man: Across the Spider-Verse", date: "2023-06-03", day: "Saturday", genre: "Animation", imdb: "tt9362722", poster: null },
	{ name: "Dune: Part Two", date: "2024-03-01", day: "Friday", genre: "Sci-Fi", imdb: "tt15239678", poster: "https://image.tmdb.org/t/p/w185/stub-dune-2.jpg" },
	{ name: "Dune: Part Two", date: "2024-03-09", day: "Saturday", genre: "Sci-Fi", imdb: "tt15239678", poster: "https://image.tmdb.org/t/p/w185/stub-dune-2.jpg" },
];

/** Every film seen, oldest first. */
const amcLog = (today: string) => [...AMC_EARLIER.map((f) => ({ ...f, theatre: "AMC Metreon 16" })), ...amcSeen(today).reverse()];

/** amc `film({ name })` as the real one answers it (data/src/amc/tools.ts),
 *  over every film seen, oldest first. */
function amcFilmLookup(name: string, today: string) {
	const all = amcLog(today);
	const want = titleKey(name);
	const exact = all.filter((f) => titleMatch(want, f.name) === "exact");
	const hits = exact.length ? exact : all.filter((f) => titleMatch(want, f.name) === "part");
	const names = [...new Set(hits.map((f) => f.name).reverse())];
	if (!exact.length && names.length !== 1) return { name, found: false, candidates: names.slice(0, 10) };
	const f = hits.at(-1)!;
	return { name: f.name, found: true, genre: f.genre, imdb: f.imdb, poster: f.poster, showings: hits.slice(-20).map(({ date, day, theatre }) => ({ date, day, theatre })) };
}

/** The day the stand-in's listening history starts. */
export const MUSIC_SINCE = "2025-03-02";

const ARTISTS = ["The Shins", "Mitski", "Big Thief", "Olivia Dean", "Lorde"];
const SONGS: [string, string][] = [
	["New Slang", "The Shins"],
	["Nobody", "Mitski"],
	["Dive", "Olivia Dean"],
	["Simulation Swarm", "Big Thief"],
	["Supercut", "Lorde"],
];
/** A picture in Spotify's three sizes, and a page there: made-up ids. */
const slug = (name: string) => name.toLowerCase().replace(/[^a-z]+/g, "-");
const images = (name: string) => [640, 300, 64].map((n) => ({ url: `https://i.scdn.co/image/${slug(name)}-${n}`, width: n, height: n }));
const page = (kind: string, name: string) => ({ url: `https://open.spotify.com/${kind}/${slug(name)}` });
/** Who and what has no picture: a row keeps its empty slot. */
const NO_ART = ["Big Thief", "Simulation Swarm"];
const photo = (name: string) => ({ ...(NO_ART.includes(name) ? {} : { artist_images: images(name) }), ...page("artist", name) });
const cover = (kind: "track" | "album", name: string) => ({ ...(NO_ART.includes(name) ? {} : { album_images: images(name) }), ...page(kind, name) });
/** A year's figures in the stand-in: a whole year 1.0, a part of one less. */
const scaled = (share: number) => ({
	artists: ARTISTS.map((name, i) => ({ name, plays: Math.round((600 - i * 90) * share), minutes: Math.round((1800 - i * 270) * share), ...photo(name) })),
	tracks: SONGS.map(([name, artist], i) => ({ name, artist, plays: Math.round((98 - i * 9) * share), minutes: Math.round((320 - i * 30) * share), ...cover("track", name) })),
});

/** A year with no plays: outside the history. */
const noPlays = (year: number, since: string | null = MUSIC_SINCE) => ({
	year,
	since,
	from: `${year}-01-01`,
	through: `${year}-01-01`,
	complete: false,
	minutes: 0,
	plays: 0,
	artists: 0,
	new_artists: 0,
	top_artists: [] as { name: string; artist?: string; plays: number; minutes: number }[],
	top_tracks: [] as { name: string; artist?: string; plays: number; minutes: number }[],
	top_album: null as { name: string; artist?: string; plays: number; minutes: number } | null,
	late_night_share: 0,
	peak_hour: null as number | null,
});

/** music `wrapped`: whole for a year after MUSIC_SINCE's, in part for its
 *  year, nothing before; this year runs through today. */
function musicWrapped(year: number, today: string) {
	const y = Number(MUSIC_SINCE.slice(0, 4));
	const current = year === Number(today.slice(0, 4));
	const through = current ? today : `${year}-12-31`;
	if (year < y || year > Number(today.slice(0, 4))) return noPlays(year);
	const share = year === y ? 0.8 : 1;
	const { artists, tracks } = scaled(share);
	return {
		year,
		from: year === y ? MUSIC_SINCE : `${year}-01-01`,
		through,
		complete: year > y,
		since: MUSIC_SINCE,
		minutes: Math.round(41_280 * share),
		plays: Math.round(12_904 * share),
		artists: Math.round(1021 * share),
		new_artists: Math.round(312 * share),
		top_artists: artists,
		top_tracks: tracks,
		top_album: { name: "Oh, Inverted World", artist: "The Shins", plays: Math.round(402 * share), minutes: Math.round(1200 * share), ...cover("album", "Oh, Inverted World") },
		late_night_share: 0.18,
		peak_hour: 23,
	};
}

/** The year or month a stats period names; "all" from MUSIC_SINCE. */
function periodSpan(period: string, today: string): [string, string] {
	if (period === "all") return [MUSIC_SINCE, today];
	if (/^\d{4}$/.test(period)) return [`${period}-01-01`, `${period}-12-31`];
	return [`${period}-01`, `${period}-28`];
}

/** music `stats`: top from the year's figures, counts, first and last. */
function musicStatsTool(i: Record<string, unknown>, today: string) {
	const period = String(i.period ?? "all");
	const [from, to] = periodSpan(period, today);
	const complete = from >= MUSIC_SINCE;
	const year = period === "all" ? Number(today.slice(0, 4)) : Number(period.slice(0, 4));
	const w = musicWrapped(year, today);
	const base = { metric: i.metric, kind: i.kind, from, to, complete, since: MUSIC_SINCE };
	const pick = <T extends { name: string; artist?: string }>(xs: T[]) => xs.filter((e) => (!i.artist || (e.artist ?? e.name) === i.artist) && (!i.track || e.name === i.track));
	if (i.metric === "top") {
		const rows = i.kind === "track" ? pick(w.top_tracks) : i.kind === "album" ? (w.top_album ? [w.top_album] : []) : pick(w.top_artists);
		return { ...base, rows: rows.slice(0, Number(i.limit ?? 5)) };
	}
	if (i.metric === "count") {
		const hit = i.track ? pick(w.top_tracks)[0] : i.artist ? pick(w.top_artists)[0] : { plays: w.plays, minutes: w.minutes };
		return { ...base, plays: hit?.plays ?? 0, minutes: hit?.minutes ?? 0 };
	}
	const known = !i.artist || ARTISTS.includes(String(i.artist));
	const heard = (day: string) => (known ? { day, name: String(i.track ?? i.artist ?? "New Slang"), ...(i.track && i.artist ? { artist: String(i.artist) } : !i.artist && !i.track ? { artist: "The Shins" } : {}) } : null);
	return i.metric === "first" ? { ...base, first: heard(MUSIC_SINCE) } : { ...base, last: heard(today) };
}

/** music `moments`: one of each, in the stand-in's year. */
function musicMomentsTool(i: Record<string, unknown>, today: string) {
	const year = Number(i.year ?? today.slice(0, 4));
	const w = musicWrapped(year, today);
	const kinds = String(i.kinds ?? "discoveries,streaks,obsession,comebacks,late_night").split(",");
	const n = Number(i.limit ?? 3);
	const has = w.plays > 0;
	return {
		year,
		from: w.from,
		to: w.through,
		complete: w.complete,
		since: MUSIC_SINCE,
		...(kinds.includes("discoveries") ? { discoveries: has ? [{ name: "Olivia Dean", plays: 380, minutes: 1100, first_day: `${year}-02-14`, ...photo("Olivia Dean") }, { name: "Geese", plays: 41, minutes: 130, first_day: `${year}-06-01`, ...photo("Geese") }].slice(0, n) : [] } : {}),
		...(kinds.includes("streaks") ? { streaks: has ? [{ name: "Mitski", days: 23, from: `${year}-03-03`, to: `${year}-03-25` }, { name: "The Shins", days: 12, from: `${year}-07-01`, to: `${year}-07-12` }].slice(0, n) : [] } : {}),
		...(kinds.includes("obsession") ? { obsession: has ? { track: "Nobody", artist: "Mitski", week_of: `${year}-03-09`, plays: 41, share: 0.62, ...cover("track", "Nobody") } : null } : {}),
		...(kinds.includes("comebacks") ? { comebacks: has ? [{ name: "Lorde", gap_days: 412, back_day: `${year}-06-16`, plays_after: 30, ...photo("Lorde") }].slice(0, n) : [] } : {}),
		...(kinds.includes("late_night") ? { late_night: { share: has ? 0.18 : 0, peak_hour: has ? 23 : null, hours: Array.from({ length: 24 }, (_, h) => (has ? (h === 23 ? 3000 : 1000) : 0)) } } : {}),
	};
}

/** music `history`: the stand-in's track, played 41 times since MUSIC_SINCE. */
const musicHistoryTool = (_: Record<string, unknown>, today: string) => ({
	since: MUSIC_SINCE,
	track: { plays: 41, first_day: MUSIC_SINCE, last_day: today },
	artist: { plays: 600, first_day: MUSIC_SINCE, rank_year: 1, year: Number(today.slice(0, 4)) },
});


// Volo softball: three seasons of Tuesday games (a regular season of six
// weeks, then the bracket). Spring topped the table and lost the Final
// (2nd, not 1st); Summer won the title; Fall began five weeks ago, its
// sixth week is next Tuesday-ish (today + 4) and its bracket to come.

type StubGame = { at: number; opponent: string; round?: string; score?: [number, number] };
type StubSeason = { label: string; start: number; teams: number; rank: number; seed: number | null; champion: boolean; table: [number, number, number]; games: StubGame[] };

const OPPONENTS = ["Alphas", "Bravos", "Charlies", "Deltas", "Echoes", "Foxtrots"];
const regular = (start: number, scores: ([number, number] | undefined)[]): StubGame[] => scores.map((score, i) => ({ at: start + 7 * i, opponent: OPPONENTS[i]!, ...(score ? { score } : {}) }));

const VOLO_SEASONS: StubSeason[] = [
	{
		label: "Spring",
		start: -240,
		teams: 8,
		rank: 1,
		seed: 1,
		champion: false,
		table: [5, 1, 0],
		games: [...regular(-240, [[12, 4], [9, 3], [7, 8], [15, 2], [11, 6], [10, 9]]), { at: -198, opponent: "Bravos", round: "Semifinals", score: [13, 3] }, { at: -191, opponent: "Alphas", round: "Finals", score: [9, 13] }],
	},
	{
		label: "Summer",
		start: -150,
		teams: 8,
		rank: 2,
		seed: 2,
		champion: true,
		table: [4, 2, 0],
		games: [...regular(-150, [[6, 10], [14, 5], [8, 8], [12, 7], [5, 9], [16, 4]]), { at: -108, opponent: "Charlies", round: "Semifinals", score: [11, 3] }, { at: -101, opponent: "Deltas", round: "Finals", score: [10, 8] }],
	},
	{ label: "Fall", start: -31, teams: 6, rank: 2, seed: null, champion: false, table: [3, 2, 0], games: regular(-31, [[10, 4], [3, 9], [12, 11], [6, 7], [15, 5], undefined]) },
];

const ROUND_ORDER: Record<string, number> = { Semifinals: 1, Finals: 2 };

/** volo `seasons({ sport: "softball" })`, newest first, as the real tool answers. */
function voloSeasonsTool(today: string) {
	let running = 0;
	const year = today.slice(0, 4);
	const all = VOLO_SEASONS.map((s) => {
		const schedule = s.games.map((g) => {
			const date = addDays(today, g.at);
			const result = g.score ? (g.score[0] > g.score[1] ? "W" : g.score[0] < g.score[1] ? "L" : "T") : null;
			if (g.score) running += g.score[0] - g.score[1];
			return {
				date,
				opponent: g.opponent,
				playoff: !!g.round,
				...(g.round ? { round: g.round } : { week: (g.at - s.start) / 7 + 1 }),
				result,
				score: g.score ? `${g.score[0]}–${g.score[1]}` : null,
				for: g.score ? g.score[0] : null,
				against: g.score ? g.score[1] : null,
				running: g.score ? running : null,
			};
		});
		const decided = schedule.filter((g) => g.result);
		const over = decided.length === schedule.length;
		const exit = s.games.filter((g) => g.round).at(-1);
		const place = !over ? s.rank : s.champion ? 1 : exit ? 2 ** (2 - ROUND_ORDER[exit.round!]!) + 1 : s.rank;
		const runs = { for: decided.reduce((n, g) => n + g.for!, 0), against: decided.reduce((n, g) => n + g.against!, 0) };
		return {
			name: `${s.label} ${year}`,
			season: `${s.label} ${year}`,
			sport: "Softball",
			started: addDays(today, s.start),
			status: over ? "completed" : "active",
			team: "Us",
			record: { wins: s.table[0], losses: s.table[1], ties: s.table[2] },
			finish: { place, of: s.teams, final: over },
			...(over && place !== s.rank ? { tableRank: s.rank } : {}),
			seed: s.seed,
			champion: s.champion,
			games: schedule.length,
			decided: decided.length,
			runs: { ...runs, diff: runs.for - runs.against },
			schedule,
		};
	});
	const games = all.flatMap((s) => s.schedule);
	const scored = games.filter((g) => g.result);
	const runs = { for: scored.reduce((n, g) => n + g.for!, 0), against: scored.reduce((n, g) => n + g.against!, 0) };
	return {
		through: addDays(today, -1),
		sport: "softball",
		seasons: all.reverse(),
		overall: { wins: scored.filter((g) => g.result === "W").length, losses: scored.filter((g) => g.result === "L").length, ties: scored.filter((g) => g.result === "T").length, runs: { ...runs, diff: runs.for - runs.against } },
		unscored: games.length - scored.length,
	};
}

/** Every stand-in game, newest first, as recent and next answer one. */
function voloGames(today: string) {
	return voloSeasonsTool(today).seasons.flatMap((s) =>
		[...s.schedule].reverse().map((g) => ({ date: g.date, season: s.season, sport: "Softball", opponent: g.opponent, playoff: g.playoff, ...("round" in g ? { round: g.round } : {}), ...("week" in g ? { week: g.week } : {}), result: g.result, score: g.score })),
	);
}

const TOOLS: Record<string, Tool> = {
	"music.wrapped": (i, today) => musicWrapped(Number(i.year ?? today.slice(0, 4)), today),
	"music.stats": musicStatsTool,
	"music.moments": musicMomentsTool,
	"music.history": musicHistoryTool,
	"hevy.muscles": (i, today) => hevyMuscles(today, Number(i.days ?? 28)),
	"hevy.session": (i, today) => hevySession(today, Number(i.ago ?? 0), i.weekday === undefined ? null : Number(i.weekday)),
	"hevy.lately": (i, today) => hevyLately(today, Number(i.weeks ?? 4)),
	"hevy.progress": (i, today) => hevyProgress(today, i),
	"github.contributions": (i, today) => githubContributions(today, Number(i.days ?? 30)),
	"github.days": (i, today) => githubDays(today, Number(i.days ?? 28)),
	"github.streaks": (_, today) => githubStreaks(today),
	"github.projects": (i, today) => githubProjects(today, Number(i.days ?? 14), Number(i.limit ?? 5)),
	"github.languages": (i, today) => githubLanguages(today, Number(i.days ?? 365)),
	"github.releases": (i, today) => githubReleases(today, Number(i.limit ?? 10), i.days === undefined ? null : Number(i.days)),
	...bikeTools(rideLog),
	"amc.recent": (i, today) => {
		const { from, to } = i as { from?: string; to?: string };
		const all = amcLog(today).reverse().filter((f) => (!from || f.date >= from) && (!to || f.date <= to));
		return { total: all.length, films: all.slice(0, Number(i.limit ?? 10)) };
	},
	"pageviews.trend": (i, today) => pageviewsTrend(today, i),
	"pageviews.top": (i, today) => pageviewsTop(today, i),
	"amc.film": (i, today) => amcFilmLookup(String(i.name ?? ""), today),
	"amc.upcoming": (_, today) => ({ films: [amcFilm(today, -6, "Avatar: Fire and Ash", "Sci-Fi", "tt1757678", "https://image.tmdb.org/t/p/w185/stub-avatar.jpg")] }),
	"volo.seasons": (_, today) => voloSeasonsTool(today),
	"volo.recent": (i, today) => ({ through: addDays(today, -1), games: voloGames(today).filter((g) => g.date <= today).slice(0, Number(i.limit ?? 5)) }),
	"volo.next": (_, today) => {
		const g = voloGames(today).filter((x) => x.date > today && !x.result).at(-1);
		if (!g) return { through: addDays(today, -1), game: null };
		const { result: _r, score: _s, ...rest } = g;
		return { through: addDays(today, -1), game: { ...rest, time: "8:00 PM", timezone: "America/Los_Angeles" } };
	},
};

/** Each tool's answer with nothing in it, as the real one gives it: a log
 *  with no rows yet, nothing booked. */
const EMPTY: Record<string, Tool> = {
	"music.wrapped": (i, today) => noPlays(Number(i.year ?? today.slice(0, 4)), null),
	"music.stats": (i) => ({ metric: i.metric, kind: i.kind, from: "2026-01-01", to: "2026-12-31", complete: false, since: null, ...(i.metric === "top" ? { rows: [] } : i.metric === "count" ? { plays: 0, minutes: 0 } : { [String(i.metric)]: null }) }),
	"music.moments": (i, today) => {
		const year = Number(i.year ?? today.slice(0, 4));
		return { ...musicMomentsTool({ ...i, year: 1999 }, today), year, from: `${year}-01-01`, to: `${year}-01-01`, since: null };
	},
	"music.history": () => ({ since: null, track: null, artist: null }),
	"hevy.muscles": () => ({ from: null, through: null, groups: [] }),
	"hevy.session": () => ({ session: null }),
	"hevy.lately": (i) => ({ through: null, weeks: Number(i.weeks ?? 4), groups: [], days: [], plannedDays: 0, plannedDaysHit: 0, weeksOnPlan: 0, record: null }),
	"hevy.progress": () => ({ from: null, through: null, exercises: [] }),
	"github.contributions": () => ({ from: null, through: null, contributions: 0, active: 0, busiest: null, commits: 0, languages: [], projects: [] }),
	"github.days": () => ({ from: null, through: null, days: [] }),
	"github.streaks": () => ({ from: null, through: null, active: 0, contributions: 0, current: { days: 0 }, longest: null }),
	"github.projects": () => ({ from: null, through: null, projects: [] }),
	"github.languages": () => ({ from: null, through: null, commits: 0, languages: [], months: [] }),
	"github.releases": (i, today) => ({ from: i.days === undefined ? null : addDays(today, -(Number(i.days) - 1)), through: null, total: 0, releases: [] }),
	...bikeTools(() => []),
	"amc.recent": () => ({ total: 0, films: [] }),
	"amc.upcoming": () => ({ films: [] }),
	"amc.film": (i) => ({ name: String(i.name ?? ""), found: false, candidates: [] }),
	"pageviews.trend": (i) => ({ days: i.days === "all" ? 0 : Number(i.days ?? 30), by: String(i.by ?? "day"), from: null, through: null, total: 0, series: [] }),
	"pageviews.top": (i) => ({ window: i.window ?? "30d", kind: i.kind ?? "all", from: null, through: null, pages: [] }),
	"volo.seasons": () => ({ through: null, sport: "softball", seasons: [], overall: { wins: 0, losses: 0, ties: 0, runs: { for: 0, against: 0, diff: 0 } }, unscored: 0 }),
	"volo.recent": () => ({ through: null, games: [] }),
	"volo.next": () => ({ through: null, game: null }),
};

/** The Spotify feed's stand-in track. */
const STUB_TRACK = { playing: true, track: "New Slang", artists: "The Shins" };

/** The live sources' stand-ins, by name: the feed plays STUB_TRACK, or
 *  answers with no track (null) when `empty` has "spotify". */
export const stubLive = (empty: readonly string[] = []) => ({
	spotify: async () => (empty.includes("spotify") ? null : STUB_TRACK),
	cursive: async () => (empty.includes("cursive") ? [] : CURSIVE),
});

export interface StubOptions {
	/** Tools ("amc.upcoming") that answer with nothing in them. */
	empty?: readonly string[];
	/** The ride log the bike tools read, in place of the made-up one (a
	 *  test's fixture, the evals' real log). */
	rides?: LogDay[];
}

/** The stand-in, for a today ("YYYY-MM-DD"). A tool it doesn't have
 *  throws, as the real one's BadInput does. `calls` records each call. */
export function dataStub(today: string, calls: { source: string; tool: string; input: Record<string, unknown> }[] = [], opts: StubOptions = {}): DataService {
	return {
		async call(source, tool, input = {}) {
			calls.push({ source, tool, input });
			const name = `${source}.${tool}`;
			const t = opts.empty?.includes(name) ? EMPTY[name] : opts.rides && name.startsWith("bike.") ? bikeTools(() => opts.rides!)[name] : TOOLS[name];
			if (!t) throw new Error(`no tool ${source}.${tool}`);
			return t(input, today);
		},
	};
}

/** The stand-in with its bike tools on a ride log's CSV (a test's fixture). */
export const rideStub = (csv: string) => dataStub("2026-12-12", [], { rides: parseRides(csv) });

/** A capability test's loader: the live sources' stand-ins, and the
 *  stand-in Data Worker as of `today`, with `empty` tools (or "spotify")
 *  answering nothing; `calls` records each call. A dataset reads as `text`
 *  gives it, or as nothing (so its parse throws). */
export const testLoader = (o: {
	today: string;
	empty?: readonly string[];
	calls?: { source: string; tool: string; input: Record<string, unknown> }[];
	text?: (name: string) => string;
	rides?: LogDay[];
}): Load => memoryLoader(o.text ?? (() => ""), { live: stubLive(o.empty), rpc: dataStub(o.today, o.calls, { empty: o.empty, rides: o.rides }) });
