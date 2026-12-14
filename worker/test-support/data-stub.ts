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
import { bikeBest, bikeMonths, bikeTotals, bikeWeek, parseRides, type LogDay } from "@whois/domain/bike-rules";
import { memoryLoader, type DataService, type Load } from "../src/core/source";
import { ridesResult } from "../src/capabilities/rides";

const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();

/** Tools by "source.tool". */
type Tool = (input: Record<string, unknown>, today: string) => unknown;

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
export function ridesOf(rows: LogDay[], args: { month?: string; weeksAgo?: number; best?: string } = {}) {
	const { month, best } = args;
	return ridesResult(bikeTotals(rows), bikeWeek(rows, args.weeksAgo ?? 0), {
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

const TOOLS: Record<string, Tool> = {
	"hevy.weeks": (i, today) => hevyWeeks(today, Number(i.weeks ?? 8)),
	"github.contributions": (i, today) => githubContributions(today, Number(i.days ?? 30)),
	...bikeTools(rideLog),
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
	...bikeTools(() => []),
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
