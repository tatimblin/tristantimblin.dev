// A stand-in Data Worker for tests and the evals' stub (worker/evals/stub.ts):
// the same `call(source, tool, input)` as data/src/index.ts, answering with
// made-up but self-consistent data relative to a given today, in the shapes
// the real tools return (src/sources/<source>.ts check them). Never the network.
//
// The made-up life: gym on Tuesday, Wednesday, Thursday and Saturday; code
// on weekdays, more on Monday, and nothing on weekends; a 2.5-mile, 15-minute
// Bay Wheels ride every Monday, Wednesday and Friday since the ride log began
// on Sep 1, 2026; three films seen at AMC (the oldest with no poster or IMDb
// id) and one booked six days ahead.

import { addDays, mondayOf } from "@whois/domain/time";
import { recentMonths } from "@whois/chat-protocol/format";
import { memoryLoader, type DataService, type Load } from "../src/core/source";

const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();

/** Days he trains in the stand-in: Tue, Wed, Thu, Sat. */
const TRAINS = new Set([2, 3, 4, 6]);
/** Planned days: Tuesday to Saturday (data/src/hevy: PLANNED_DAYS). */
const PLANNED = new Set([2, 3, 4, 5, 6]);

function hevyWeeks(today: string, n: number) {
	const through = addDays(today, -1);
	const first = addDays(mondayOf(through), -(n - 1) * 7);
	const weeks = Array.from({ length: n }, (_, i) => {
		const from = addDays(first, i * 7);
		const days = Array.from({ length: 7 }, (_, k) => addDays(from, k)).filter((d) => d <= through);
		const trained = days.filter((d) => TRAINS.has(weekday(d)));
		const planned = days.filter((d) => PLANNED.has(weekday(d)));
		return {
			from,
			through: addDays(from, 6),
			daysElapsed: days.length,
			daysTrained: trained.length,
			workouts: trained.length,
			workSets: trained.length * 18,
			effort: trained.length * 1.5,
			plannedDays: planned.length,
			plannedDaysHit: planned.filter((d) => TRAINS.has(weekday(d))).length,
		};
	});
	return { through, plan: "Tuesday to Saturday", weeks };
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

/** Days he rides in the stand-in: Mon, Wed, Fri. The log's first day. */
const RIDES = new Set([1, 3, 5]);
const LOG_SINCE = "2026-09-01";

/** bike.months (data/src/bike/tools.ts): the log's rows run through today
 *  (the job writes the day's row in the morning, UTC), with 40 rides from
 *  before it in the first row. */
function bikeMonths(today: string, n: number) {
	const series = recentMonths(today, Math.min(n, 36)).reverse().map((month) => {
		if (`${month}-31` < LOG_SINCE) return { month, known: false as const };
		const from = month === LOG_SINCE.slice(0, 7) ? addDays(LOG_SINCE, 1) : `${month}-01`;
		const days: string[] = [];
		for (let d = from; d.startsWith(month) && d <= today; d = addDays(d, 1)) days.push(d);
		const rides = days.filter((d) => RIDES.has(weekday(d))).length;
		return {
			month,
			known: true as const,
			rides,
			miles: rides * 2.5,
			hours: Math.round(rides * 2.5) / 10,
			...(month === LOG_SINCE.slice(0, 7) ? { from: LOG_SINCE } : {}),
			...(month === today.slice(0, 7) ? { to: today } : {}),
			// No gaps: only the month the log began in isn't the month.
			exact: month !== LOG_SINCE.slice(0, 7),
		};
	});
	return { months: Math.min(n, 36), through: today, series };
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

/** Tools by "source.tool". */
type Tool = (input: Record<string, unknown>, today: string) => unknown;
const TOOLS: Record<string, Tool> = {
	"hevy.weeks": (i, today) => hevyWeeks(today, Number(i.weeks ?? 8)),
	"github.contributions": (i, today) => githubContributions(today, Number(i.days ?? 30)),
	"bike.months": (i, today) => bikeMonths(today, Number(i.months ?? 12)),
	"amc.recent": (i, today) => {
		const all = amcSeen(today);
		return { total: all.length, films: all.slice(0, Number(i.limit ?? 10)) };
	},
	"amc.upcoming": (_, today) => ({ films: [amcFilm(today, -6, "Avatar: Fire and Ash", "Sci-Fi", "tt1757678", "https://image.tmdb.org/t/p/w185/stub-avatar.jpg")] }),
};

/** Each tool's answer with nothing in it, as the real one gives it: a log
 *  with no rows yet, nothing booked. */
const EMPTY: Record<string, Tool> = {
	"hevy.weeks": () => ({ through: null, plan: "Tuesday to Saturday", weeks: [] }),
	"github.contributions": () => ({ from: null, through: null, contributions: 0, active: 0, busiest: null, commits: 0, languages: [], projects: [] }),
	"bike.months": (i) => ({ months: Math.min(Number(i.months ?? 12), 36), through: null, series: [] }),
	"amc.recent": () => ({ total: 0, films: [] }),
	"amc.upcoming": () => ({ films: [] }),
};

/** The Spotify feed's stand-in track. */
export const STUB_TRACK = { playing: true, track: "New Slang", artists: "The Shins" };

/** The live sources' stand-ins, by name: the feed plays STUB_TRACK, or
 *  answers with no track (null) when `empty` has "spotify". */
export const stubLive = (empty: readonly string[] = []) => ({ spotify: async () => (empty.includes("spotify") ? null : STUB_TRACK) });

export interface StubOptions {
	/** Tools ("amc.upcoming") that answer with nothing in them. */
	empty?: readonly string[];
}

/** The stand-in, for a today ("YYYY-MM-DD"). A tool it doesn't have
 *  throws, as the real one's BadInput does. `calls` records each call. */
export function dataStub(today: string, calls: { source: string; tool: string; input: Record<string, unknown> }[] = [], opts: StubOptions = {}): DataService {
	return {
		async call(source, tool, input = {}) {
			calls.push({ source, tool, input });
			const name = `${source}.${tool}`;
			const t = opts.empty?.includes(name) ? EMPTY[name] : TOOLS[name];
			if (!t) throw new Error(`no tool ${source}.${tool}`);
			return t(input, today);
		},
	};
}

/** A capability test's loader: the live sources' stand-ins, and the
 *  stand-in Data Worker as of `today`, with `empty` tools (or "spotify")
 *  answering nothing; `calls` records each call. A dataset reads as `text`
 *  gives it, or as nothing (so its parse throws). */
export const testLoader = (o: {
	today: string;
	empty?: readonly string[];
	calls?: { source: string; tool: string; input: Record<string, unknown> }[];
	text?: (name: string) => string;
}): Load => memoryLoader(o.text ?? (() => ""), { live: stubLive(o.empty), rpc: dataStub(o.today, o.calls, { empty: o.empty }) });
