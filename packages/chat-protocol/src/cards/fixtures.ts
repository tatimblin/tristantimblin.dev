// A valid payload of every card kind, by `kind@v`: `full` carries the
// optional fields a real card does, `minimal` only what the schema
// requires. The conformance suite (conformance.test.ts) holds every kind in
// CARDS to them, so a new kind isn't done until it has both.

import type { z } from "zod";
import { addDays } from "@whois/domain/time";
import type { BodyData } from "./body";
import type { CalendarCell, CalendarData } from "./calendar";
import type { EntriesData } from "./entries";

/** "off on miss …": a row's cells by state. */
const cells = (states: string): CalendarCell[] => states.split(" ").map((state) => ({ state: state as CalendarCell["state"] }));
import type { FilmData } from "./film";
import type { ListData } from "./list";
import type { SeriesData } from "./series";
import type { StatData } from "./stat";
import type { TallyData } from "./tally";
import { themeData, type ThemeData } from "./theme";
import { PRESETS } from "../theme";
import type { TopicsData } from "./topics";
import type { TrackData } from "./track";
import type { WrappedData } from "./wrapped";
import type { Frame } from "../parts/frame";

interface Fixture<T> {
	full: T;
	minimal: T;
}

/** A point a week from the Monday `from`, one per value. */
const weekly = (from: string, ys: number[]) => ys.map((y, i) => ({ x: addDays(from, 7 * i), y }));

/** Bench press's estimated max by week, Sep 21 to Dec 7. */
const BENCH = weekly("2026-09-21", [195, 200, 200, 205, 205, 210, 205, 215, 215, 220, 220, 225]);

/** 2026's months (their first days), and miles ridden in each. */
const MONTHS = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, "0")}-01`);
const MILES = [18.4, 9.2, 26.7, 41.3, 52.8, 61.5, 78.9, 84.2, 66.1, 47.6, 39.4, 26.2];

/** A TMDB poster, as the movies tool hotlinks them. */
const poster = (id: string) => `https://image.tmdb.org/t/p/w185/${id}.jpg`;

export const FIXTURES = {
	"card@1": {
		/** The cursive tool's places: a score, a dim line, his words. */
		full: {
			name: "cursive",
			title: "eating · madrid",
			parts: [
				{
					type: "rows",
					source: "cursive",
					rows: [
						{
							title: "Quispe",
							href: "https://resy.com/cities/madrid-spain/venues/quispe",
							lead: "10/10",
							detail: "Peruvian · Madrid",
							line: "Really impressive menu and good cocktails.",
							next: "We got a wide range of small dishes, all very good and interesting.",
						},
						{ title: "Makáá", href: "https://www.google.com/maps/place/?q=place_id:ChIJIfCQnywpQg0Rnpc4GXIbeN4", lead: "9/10", detail: "Madrid" },
						{ title: "Restaurante Her", lead: "4/10", detail: "Mediterranean, Pizza · Madrid" },
					],
				},
			],
			caption: "3 of 3 places in Madrid",
		},
		minimal: { title: "readers · all time", parts: [{ type: "figure", display: "412" }] },
	} satisfies Fixture<Frame>,
	"stat@1": {
		full: {
			name: "bike",
			title: "bay wheels · lifetime",
			value: 552.3,
			display: "552.3",
			unit: "mi",
			items: [
				{ label: "rides", value: "125" },
				{ label: "average", value: "9.1 mph" },
			],
			caption: "12.3 mi in the last 7 days",
		},
		minimal: { title: "spotify · now playing", display: "New Slang" },
	} satisfies Fixture<StatData>,
	"track@1": {
		full: {
			name: "spotify",
			title: "spotify · now playing",
			track: "New Slang",
			artists: "The Shins",
			album: "Oh, Inverted World",
			href: "https://open.spotify.com/track/5mtOIJoEmMUxQ1fGv8rk2H",
			// A stand-in: the shape of Spotify's 300px covers, not a real one.
			art: "https://i.scdn.co/image/ab67616d00001e02000000000000000000000000",
			playing: true,
			progressMs: 72_000,
			durationMs: 231_000,
			at: 1_797_000_000_000,
			history: { plays: 214, firstHeard: "2021-03-04", artistRank: 1, year: 2026 },
		},
		minimal: { title: "spotify · last played", track: "New Slang", playing: false },
	} satisfies Fixture<TrackData>,
	"list@1": {
		full: {
			name: "bike",
			title: "bay wheels · last 7 days",
			items: [
				{ label: "Dec 6", value: "·" },
				{ label: "Dec 7", value: "1.2 mi" },
				{ label: "Dec 8", value: "·" },
				{ label: "Dec 9", value: "4.0 mi", detail: "2 rides" },
				{ label: "Dec 10", value: "·" },
				{ label: "Dec 11", value: "7.1 mi", detail: "3 rides, the long way round the park" },
				{ label: "Dec 12", value: "·" },
			],
			caption: "12.3 mi in all",
		},
		minimal: { title: "commits", items: [] },
	} satisfies Fixture<ListData>,
	"tally@1": {
		full: {
			name: "hevy",
			title: "gym · this week",
			metric: "days trained",
			value: 3,
			display: "3",
			unit: { one: "day trained", other: "days trained" },
			window: { label: "this week", from: "2026-12-07", to: "2026-12-13", through: "2026-12-11", rolling: false, partial: true },
			exact: true,
			target: { label: "planned so far", value: 4, display: "4" },
			items: [
				{ label: "workouts", value: "3" },
				{ label: "work sets", value: "52" },
				{ label: "planned days hit", value: "3" },
			],
		},
		minimal: {
			title: "bay wheels · November 2026",
			metric: "rides",
			value: 1,
			display: "1",
			unit: { one: "ride", other: "rides" },
			window: { label: "November 2026", from: "2026-11-01", to: "2026-11-30", through: "2026-11-30", rolling: false, partial: false },
		},
	} satisfies Fixture<z.input<typeof TallyData>>,
	"film@1": {
		full: {
			name: "amc",
			title: "AMC · seen",
			film: "You Can See Everything",
			when: "seen",
			date: "2026-11-21",
			day: "Saturday",
			genre: "Drama",
			poster: "https://image.tmdb.org/t/p/w185/Ap8QwmKfSjYbWC4XIP8w9pdn72O.jpg",
			href: "https://www.imdb.com/title/tt45368240/",
		},
		minimal: {
			title: "AMC · next",
			film: "A film whose name runs on long enough to be cut at forty columns: Part Two",
			when: "upcoming",
			date: "2026-12-18",
			day: "Friday",
		},
	} satisfies Fixture<FilmData>,
	"theme@2": {
		// A palette the model made up, dark and loud (so rainbow), kept on a link.
		full: themeData({ name: "midnight matcha", paper: "#141a12", ink: "#e6ecd8", accent: "#a3c45f", prompt: "rainbow" }, true, 1797292800000),
		// The default preset, on this page only.
		minimal: (({ shared: _, ...d }) => d)(themeData(PRESETS.paper)),
	} satisfies Fixture<z.input<typeof ThemeData>>,
	"topics@1": {
		full: {
			missing: { slug: "favorite-color" },
			items: [
				{ emoji: "🚲", name: "rides", brief: "Bay Wheels trips, miles, best days", ask: "how far have you biked?" },
				{ emoji: "🎧", name: "music", brief: "Spotify: now playing, top artists", ask: "what are you listening to?" },
				{ emoji: "🍜", name: "places", brief: "restaurant reviews on Cursive", ask: "where have you loved eating?" },
				{ emoji: "🎨", name: "theme", brief: "page colors and prompt: presets, or describe a look", ask: "switch to night" },
			],
			known: 3,
			plus: "the paint",
		},
		minimal: { items: [{ emoji: "👋", name: "about", brief: "work, home city, links", ask: "what do you do?" }], known: 1 },
	} satisfies Fixture<TopicsData>,
	"wrapped@1": {
		full: {
			name: "spotify",
			title: "spotify · 2026 wrapped",
			display: "41,280",
			value: 41280,
			unit: "min",
			items: [
				{ label: "plays", value: "12,904" },
				{ label: "artists", value: "1,021" },
				{ label: "new", value: "312" },
			],
			artists: [
				{ name: "The Shins", plays: 612 },
				{ name: "Mitski", plays: 540 },
				{ name: "Big Thief", plays: 411 },
				{ name: "Olivia Dean", plays: 380 },
				{ name: "Lorde", plays: 301 },
			],
			tracks: [
				{ name: "New Slang", artist: "The Shins", plays: 98 },
				{ name: "Nobody", artist: "Mitski", plays: 77 },
				{ name: "Dive", artist: "Olivia Dean", plays: 70 },
				{ name: "Simulation Swarm", artist: "Big Thief", plays: 64 },
				{ name: "Supercut", artist: "Lorde", plays: 51 },
			],
			album: { name: "Oh, Inverted World", artist: "The Shins", plays: 402 },
			lateNight: 0.18,
			caption: "Jan 1 – Dec 15",
		},
		minimal: { title: "spotify · since Dec 12", display: "0", artists: [], tracks: [] },
	} satisfies Fixture<WrappedData>,
	"entries@1": {
		full: {
			name: "cursive",
			title: "eating · madrid",
			rows: [
				{
					title: "Quispe",
					href: "https://resy.com/cities/madrid-spain/venues/quispe",
					lead: "10/10",
					meta: "Peruvian · Madrid",
					line: "Really impressive menu and good cocktails.",
					next: "We got a wide range of small dishes, all very good and interesting.",
				},
				{
					title: "Makáá",
					href: "https://www.google.com/maps/place/?q=place_id:ChIJIfCQnywpQg0Rnpc4GXIbeN4",
					lead: "9/10",
					meta: "Madrid",
				},
				{ title: "Restaurante Her", lead: "4/10", meta: "Mediterranean, Pizza · Madrid" },
			],
			caption: "3 of 3 places in Madrid",
		},
		minimal: { title: "eating", rows: [{ title: "Souvla" }] },
	} satisfies Fixture<EntriesData>,
	"series@1": {
		full: {
			name: "hevy",
			title: "gym · lifts, last 6 months",
			series: [
				{
					label: "bench press",
					sub: "barbell",
					points: weekly("2026-06-22", [185, 185, 190, 195, 195, 200, 200, 205, 205, 210, 205, 215, 215, 220, 220, 225]),
					gain: { display: "+40 lb", from: "185", to: "225" },
				},
				{
					label: "squat",
					sub: "barbell",
					points: weekly("2026-06-22", [225, 230, 235, 235, 240, 245, 250, 250, 255, 255, 260, 265, 265, 270, 270, 275]),
					gain: { display: "+50 lb", from: "225", to: "275" },
				},
				{
					label: "overhead press",
					sub: "dumbbell",
					points: weekly("2026-06-22", [45, 45, 50, 50, 50, 50, 55, 55, 55, 55, 55, 60, 60, 60, 60, 60]),
					gain: { display: "+15 lb", from: "45", to: "60" },
				},
			],
			mode: "line",
			caption: "Jun 22 – Dec 13",
		},
		minimal: {
			name: "bike",
			title: "bay wheels · miles a week",
			series: [{ label: "miles", points: weekly("2026-11-02", [4.2, 0, 7.1, 12.3]) }],
			mode: "line",
			caption: "Nov 2 – Nov 29",
		},
	} satisfies Fixture<SeriesData>,
	"body@1": {
		full: {
			name: "hevy",
			title: "gym · bench press",
			groups: [
				{ group: "chest", level: 1 },
				{ group: "triceps", level: 0.55 },
				{ group: "shoulders", level: 0.55 },
			],
			legend: [
				{ label: "works", value: "chest", hot: true },
				{ label: "helps", value: "triceps, shoulders" },
			],
			headline: { display: "225", unit: "lb" },
			stats: [
				{ label: "best set", display: "185 × 6" },
				{ label: "since Sep", display: "+30 lb" },
			],
			line: { points: BENCH, from: "195", to: "225" },
			live: { endedMinutesAgo: 35 },
			caption: "Sep 21 – Dec 13",
		},
		minimal: { name: "hevy", title: "gym · last session", groups: [] },
	} satisfies Fixture<BodyData>,
	"calendar@1": {
		full: {
			name: "hevy",
			title: "gym · last 4 weeks",
			columns: ["M", "T", "W", "T", "F", "S", "S"],
			rows: [
				{ label: "Nov 23", cells: cells("off on on miss on on off") },
				{ label: "Nov 30", cells: cells("off on on on on on off") },
				{ label: "Dec 7", cells: cells("off on on on on on off") },
				{ label: "Dec 14", cells: cells("off on today future future future future") },
			],
			legend: [
				{ state: "on", label: "trained" },
				{ state: "miss", label: "missed" },
			],
			stats: [
				{ label: "planned days", display: "15/16" },
				{ label: "weeks on plan", display: "2" },
			],
			caption: "Nov 23 – Dec 16",
		},
		minimal: { name: "github", title: "github · this week", rows: [{ label: "Dec 14", cells: cells("on on today future future future future") }], caption: "Dec 14 – Dec 16" },
	} satisfies Fixture<CalendarData>,
} satisfies Record<string, Fixture<unknown>>;

/** More shapes a kind takes, by `kind@v` and a name, beyond its fixtures:
 *  the catalogue (src/pages/design-system.astro) draws each, and
 *  cards.test.ts parses them. */
export const VARIANTS = {
	"card@1": {
		/** The writing tool's lines (entries@1's posts): a post's month as
		 *  the lead, a line under its title, opening in the tray at it. */
		posts: {
			name: "posts",
			title: "writing · cars",
			parts: [
				{
					type: "rows",
					source: "writing",
					rows: [
						{
							title: "Connected Vehicles as a Health Device",
							lead: "Nov 2023",
							date: "2023-11-14",
							href: "https://tristantimblin.dev/txt/why-i-joined-fisker/#intro",
							slug: "why-i-joined-fisker",
							anchor: "intro",
							line: "That logger saw speed, distance and hard braking.",
							next: "The car I work on sees far more, on every trip, and nobody has to install anything.",
						},
						{
							title: "No Honey, We Have a Dashboard at Home",
							lead: "May 2023",
							date: "2023-05-22",
							href: "https://tristantimblin.dev/txt/no-honey-we-have-a-dashboard-at-home/",
							slug: "no-honey-we-have-a-dashboard-at-home",
						},
					],
				},
			],
		},
		/** The readers tool's count: visitors over a window, against the one before. */
		readersCount: {
			name: "pageviews",
			title: "readers · the last 30 days",
			parts: [
				{
					type: "figure",
					source: "readers",
					display: "412",
					value: 412,
					unit: "visitors",
					note: "Nov 12 – Dec 11",
					stats: [{ label: "the 30 days before", value: "380 (32 more)" }],
				},
			],
		},
		/** The readers tool's trend: the total beside a line by week. */
		readersTrend: {
			name: "pageviews",
			title: "readers · this year",
			parts: [
				{ type: "figure", source: "readers", display: "1,204", unit: "visitors", stats: [{ label: "busiest week", value: "Nov 16 (212)" }] },
				{ type: "chart", source: "readers", series: [{ label: "visitors", sub: "by week", points: weekly("2026-09-21", [40, 62, 55, 90, 212, 120, 98, 75]) }] },
			],
			caption: "Jul 30 – Dec 11",
		},
		/** The readers tool's most read: a read count in the month's place. */
		readersTop: {
			name: "pageviews",
			title: "readers · most read, all time",
			parts: [
				{
					type: "rows",
					source: "readers",
					rows: [
						{
							title: "No Honey, We Have a Dashboard at Home",
							date: "2023-05-22",
							lead: "30 reads",
							href: "https://tristantimblin.dev/txt/no-honey-we-have-a-dashboard-at-home/",
							slug: "no-honey-we-have-a-dashboard-at-home",
						},
						{ title: "Trie Autocomplete", date: "2026-11-14", lead: "a few reads", href: "https://tristantimblin.dev/demo/trie-autocomplete/" },
					],
				},
			],
		},
		/** The movies tool's films seen lately: a poster a row, an empty slot where one has none. */
		moviesList: {
			name: "amc",
			title: "AMC · seen",
			parts: [
				{
					type: "rows",
					source: "movies",
					form: "images",
					rows: [
						{ title: "You Can See Everything", lead: "Nov 21, 2026", date: "2026-11-21", detail: "Drama", href: "https://www.imdb.com/title/tt45368240/", media: { src: poster("Ap8QwmKfSjYbWC4XIP8w9pdn72O"), ratio: 2 / 3 } },
						{ title: "Hamnet", lead: "Nov 17, 2026", date: "2026-11-17", detail: "Drama", href: "https://www.imdb.com/title/tt14905854/", media: { src: poster("hamnet"), ratio: 2 / 3 } },
						{ title: "A Film Nobody Indexed", lead: "Nov 13, 2026", date: "2026-11-13" },
					],
				},
			],
		},
		/** The music tool's top songs: a cover a row, an empty slot where one has none. */
		topSongs: {
			name: "spotify",
			title: "spotify · top songs · 2026",
			parts: [
				{
					type: "rows",
					source: "music",
					form: "images",
					rows: [
						{ title: "01 New Slang", value: "98 plays", detail: "The Shins", href: "https://open.spotify.com/track/new-slang", media: { src: "https://i.scdn.co/image/new-slang", ratio: 1 } },
						{ title: "02 Simulation Swarm", value: "71 plays", detail: "Big Thief", href: "https://open.spotify.com/track/simulation-swarm" },
					],
				},
			],
			caption: "my listening history starts Mar 2, 2026",
		},
		/** The music tool's obsession: one song, its cover large. */
		obsession: {
			name: "spotify",
			title: "spotify · obsession · 2026",
			parts: [
				{
					type: "rows",
					source: "music",
					form: "images",
					rows: [{ title: "Nobody", value: "41 plays", detail: "62% of the week of Mar 9 · Mitski", href: "https://open.spotify.com/track/nobody", media: { src: "https://i.scdn.co/image/nobody", ratio: 1 } }],
				},
			],
		},
		/** The rides tool's lifetime: the miles, the rides and speed, a note under them. */
		rides: {
			name: "bike",
			title: "bay wheels · lifetime",
			parts: [
				{
					type: "figure",
					source: "rides",
					display: "552.3",
					value: 552.3,
					unit: "mi",
					stats: [
						{ label: "rides", value: "125" },
						{ label: "average", value: "9.1 mph" },
					],
					note: "12.3 mi in the last 7 days",
				},
			],
		},
		/** The softball tool's record: a count over the seasons it spans, the window under it. */
		softball: {
			name: "volo",
			title: "softball · every season",
			parts: [
				{
					type: "figure",
					source: "softball",
					display: "58–27–1",
					value: 58,
					unit: "record",
					window: { label: "every season", from: "2022-06-07", to: "2026-12-15", through: "2026-12-15", rolling: false, partial: false },
					stats: [
						{ label: "seasons", value: "11" },
						{ label: "title", value: "1" },
					],
				},
			],
		},
		/** Bars: the rides tool's miles by month, a bar a month. */
		ridesMonths: {
			name: "bike",
			title: "bay wheels · miles by month",
			parts: [
				{ type: "figure", source: "rides", display: "552.3", value: 552.3, unit: "mi", stats: [{ label: "best month", value: "Aug (84.2)" }] },
				{ type: "chart", source: "rides", mode: "bars", series: [{ label: "miles", sub: "by month", points: MONTHS.map((x, i) => ({ x, y: MILES[i]! })) }] },
			],
			caption: "Jan – Dec 2026",
		},
		/** Bars marked: the softball tool's runs a game, won (W) or lost (L). */
		softballRuns: {
			name: "volo",
			title: "softball · runs a game, fall '26",
			parts: [
				{ type: "figure", source: "softball", display: "6–3", unit: "record", stats: [{ label: "runs", value: "71" }] },
				{
					type: "chart",
					source: "softball",
					mode: "bars",
					series: [{ label: "runs", sub: "a game", points: weekly("2026-09-14", [9, 4, 12, 7, 0, 8, 11, 5, 15]).map((p, i) => ({ ...p, mark: "WLWWLWWLW"[i] as "W" | "L" })) }],
				},
			],
			caption: "Sep 14 – Nov 9",
		},
		/** Bars as small multiples: miles and rides by month, a row each. */
		ridesMonthsBoth: {
			name: "bike",
			title: "bay wheels · by month",
			parts: [
				{ type: "figure", source: "rides", stats: [{ label: "miles", value: "552.3" }, { label: "rides", value: "125" }] },
				{
					type: "chart",
					source: "rides",
					mode: "bars",
					series: [
						{ label: "miles", points: MONTHS.map((x, i) => ({ x, y: MILES[i]! })) },
						{ label: "rides", points: MONTHS.map((x, i) => ({ x, y: [4, 2, 6, 9, 12, 14, 18, 19, 15, 11, 9, 6][i]! })) },
					],
				},
			],
			caption: "Jan – Dec 2026",
		},
		/** Bars stacked: the code tool's languages, a bar a month. */
		codeLanguages: {
			name: "github",
			title: "GitHub · languages, last 12 months",
			parts: [
				{
					type: "chart",
					source: "code",
					mode: "bars",
					stack: true,
					series: [
						{ label: "TypeScript", sub: "53%", points: MONTHS.map((x, i) => ({ x, y: [16, 9, 12, 21, 0, 28, 38, 110, 230, 850, 330, 230][i]! })) },
						{ label: "Rust", sub: "30%", points: MONTHS.map((x, i) => ({ x, y: [62, 64, 90, 12, 84, 9, 58, 170, 150, 6, 150, 300][i]! })) },
						{ label: "JavaScript", sub: "14%", points: MONTHS.map((x, i) => ({ x, y: [3, 2, 8, 0, 0, 40, 4, 6, 7, 5, 260, 210][i]! })) },
						{ label: "other", sub: "3%", points: MONTHS.map((x, i) => ({ x, y: [0, 0, 20, 0, 0, 14, 0, 25, 0, 40, 0, 0][i]! })) },
					],
				},
			],
			caption: "by commits, public repos",
		},
		/** Row bars: the music tool's top artists, each one's plays a share of the first's. */
		topArtists: {
			name: "spotify",
			title: "spotify · top artists, 2026",
			parts: [
				{
					type: "rows",
					source: "music",
					rows: [
						{ title: "01 The Shins", value: "612 plays", bar: 1 },
						{ title: "02 Mitski", value: "540 plays", bar: 0.88 },
						{ title: "03 Big Thief", value: "311 plays", bar: 0.51 },
						{ title: "04 Alvvays", value: "164 plays", bar: 0.27 },
						{ title: "05 Japanese Breakfast", value: "92 plays", bar: 0.15 },
					],
				},
			],
		},
		/** The code tool's days: the weeks day by day, the stats beside them. */
		code: {
			name: "github",
			title: "GitHub · last 2 weeks",
			parts: [
				{
					type: "grid",
					source: "code",
					rows: [
						{ label: "Dec 7", cells: [{ state: "on", level: 0.33 }, { state: "on" }, { state: "on", level: 0.67 }, { state: "on" }, { state: "on", level: 0.67 }, { state: "miss" }, { state: "on", level: 0 }] },
						{ label: "Dec 14", cells: [{ state: "on", level: 0.67 }, { state: "on" }, { state: "on", level: 0.33 }, { state: "today" }, { state: "future" }, { state: "future" }, { state: "future" }] },
					],
					legend: [
						{ state: "on", label: "committed" },
						{ state: "miss", label: "nothing" },
					],
				},
				{
					type: "figure",
					source: "code",
					stats: [
						{ label: "active days", value: "9 of 10" },
						{ label: "streak", value: "3 days" },
					],
				},
			],
			caption: "Dec 7 – Dec 20",
		},
		/** The music tool's wrapped: the minutes over the top artist, song and album, the late nights under them. */
		wrappedArt: {
			name: "spotify",
			title: "spotify · 2026 wrapped",
			parts: [
				{ type: "figure", source: "music", display: "41,280", value: 41280, unit: "min", stats: [{ label: "plays", value: "12,904" }] },
				{
					type: "rows",
					source: "music",
					form: "images",
					rows: [
						{ title: "The Shins", lead: "top artist", value: "612 plays", href: "https://open.spotify.com/artist/the-shins", media: { src: "https://i.scdn.co/image/the-shins", ratio: 1 } },
						{ title: "New Slang", lead: "top song", value: "98 plays", detail: "The Shins", href: "https://open.spotify.com/track/new-slang", media: { src: "https://i.scdn.co/image/new-slang", ratio: 1 } },
						{ title: "Oh, Inverted World", lead: "top album", value: "240 plays", detail: "The Shins", href: "https://open.spotify.com/album/oh-inverted-world" },
					],
				},
			],
			caption: ["late nights: 18% after midnight", "so far, through Dec 15"],
		},
		/** The same with no pictures: its two ranked lists, the top album and late nights under them. */
		wrapped: {
			name: "spotify",
			title: "spotify · 2026 wrapped",
			parts: [
				{ type: "figure", source: "music", display: "41,280", value: 41280, unit: "min", stats: [{ label: "plays", value: "12,904" }] },
				{ type: "rows", source: "music", label: "top artists", rows: [{ title: "01 The Shins", value: "612 plays" }, { title: "02 Mitski", value: "540 plays" }] },
				{ type: "rows", source: "music", label: "top songs", rows: [{ title: "01 New Slang", value: "98 plays", detail: "The Shins" }] },
			],
			caption: ["top album: Oh, Inverted World by The Shins", "late nights: 18% after midnight"],
		},
		/** The lifting tool's exercise: the body, the max by week under it. */
		lifting: {
			name: "hevy",
			title: "gym · bench press",
			parts: [
				{
					type: "body",
					source: "lifting",
					groups: [
						{ group: "chest", level: 1 },
						{ group: "triceps", level: 0.55 },
					],
					headline: { display: "225", unit: "lb" },
					stats: [{ label: "best set", display: "185 × 6" }],
				},
				{ type: "chart", source: "lifting", series: [{ label: "gym · bench press", points: BENCH }], ends: ["Sep 21 · 195", "Dec 7 · 225"] },
			],
			caption: "Sep 21 – Dec 13",
		},
		/** The now_playing tool's track: the live bar, his history with it. */
		nowPlaying: {
			name: "spotify",
			title: "spotify · now playing",
			parts: [{ type: "track", source: "music", track: "New Slang", artists: "The Shins", playing: true, progressMs: 72000, durationMs: 231000, history: { plays: 214, firstHeard: "2021-03-04" } }],
		},
		/** The movies tool's next booking: one film, its poster large. */
		film: {
			name: "amc",
			title: "AMC · next",
			parts: [
				{
					type: "rows",
					source: "movies",
					form: "images",
					rows: [{ title: "Avatar: Fire and Ash", lead: "Dec 18, 2026", date: "2026-12-18", detail: "Science Fiction", href: "https://www.imdb.com/title/tt1757678/", media: { src: poster("avatar"), ratio: 2 / 3 } }],
				},
			],
		},
	},
	"entries@1": {
		/** The writing tool's lines: a post's month as the lead, a row a
		 *  line of it (the first opens in the tray at the line). */
		posts: {
			name: "posts",
			title: "writing · cars",
			rows: [
				{
					title: "Connected Vehicles as a Health Device",
					lead: "Nov 2023",
					date: "2023-11-14",
					href: "https://tristantimblin.dev/txt/why-i-joined-fisker/#intro",
					slug: "why-i-joined-fisker",
					anchor: "intro",
					line: "That logger saw speed, distance and hard braking.",
					next: "The car I work on sees far more, on every trip, and nobody has to install anything.",
				},
				{
					title: "No Honey, We Have a Dashboard at Home",
					lead: "May 2023",
					date: "2023-05-22",
					href: "https://tristantimblin.dev/txt/no-honey-we-have-a-dashboard-at-home/",
					slug: "no-honey-we-have-a-dashboard-at-home",
				},
			],
		},
		/** The posts tool's demos: no slug, a link to the site in the same tab. */
		demo: {
			title: "demos · latest",
			rows: [{ title: "Sutro", lead: "Sep 2026", date: "2026-09-26", href: "https://tristantimblin.dev/demo/sutro/" }],
		},
		/** The readers tool's most-read posts: a read count in the month's place. */
		mostRead: {
			name: "pageviews",
			title: "readers · most read, all time",
			rows: [
				{
					title: "No Honey, We Have a Dashboard at Home",
					date: "2023-05-22",
					lead: "30 reads",
					href: "https://tristantimblin.dev/txt/no-honey-we-have-a-dashboard-at-home/",
					slug: "no-honey-we-have-a-dashboard-at-home",
				},
				{ title: "Trie Autocomplete", date: "2026-11-14", lead: "a few reads", href: "https://tristantimblin.dev/demo/trie-autocomplete/" },
			],
		},
	},
	"series@1": {
		/** The code tool's trend: contributions a week over the last year, the busiest week. */
		codeTrend: {
			name: "github",
			title: "GitHub · last year",
			headline: { display: "4,667", unit: "contributions" },
			stats: [{ label: "busiest week", display: "Oct 9 (415)" }],
			series: [
				{
					label: "a week",
					points: weekly("2025-12-19", [
						73, 52, 73, 91, 41, 87, 73, 53, 81, 55, 101, 61, 68, 102, 42, 80, 84, 81, 90, 63, 96, 72, 61, 108, 87, 75, 93, 74, 89, 74, 88, 114, 56, 102, 96, 67, 104, 77, 115, 83, 83, 126, 415,
						95, 107, 62, 109, 86, 110, 94, 76, 122,
					]),
				},
			],
			mode: "line",
			caption: "Dec 19, 2025 – Dec 17, 2026",
		},
		oneLift: {
			name: "hevy",
			title: "gym · deadlift",
			series: [{ label: "deadlift", sub: "barbell", points: BENCH.map((p) => ({ ...p, y: p.y + 90 })), gain: { display: "+30 lb", from: "285", to: "315" } }],
			mode: "line",
			caption: "Sep 21 – Dec 13",
		},
	},
	"body@1": {
		session: {
			name: "hevy",
			title: "gym · today · leg day",
			groups: [
				{ group: "quadriceps", level: 1 },
				{ group: "hamstrings", level: 1 },
				{ group: "glutes", level: 1 },
				{ group: "calves", level: 1 },
				{ group: "abdominals", level: 0.55 },
			],
			legend: [
				{ label: "worked", value: "quads, hamstrings, glutes, calves", hot: true },
				{ label: "a little", value: "abs" },
				{ label: "new best", value: "landmine squat 187 lb", hot: true },
			],
			stats: [
				{ label: "work sets", display: "19" },
				{ label: "time", display: "34 min" },
			],
			live: { endedMinutesAgo: 35 },
			caption: "Dec 16",
		},
		/** What he usually does on today's weekday, not done: lifting `today` before it's saved. */
		usual: {
			name: "hevy",
			title: "gym · thursdays · shoulders and abs",
			groups: [
				{ group: "shoulders", level: 1 },
				{ group: "abdominals", level: 1 },
				{ group: "triceps", level: 0.55 },
			],
			legend: [
				{ label: "usually", value: "shoulders, abs", hot: true },
				{ label: "a little", value: "triceps" },
			],
			caption: "Dec 10",
		},
		lately: {
			name: "hevy",
			title: "gym · worked lately",
			groups: [
				{ group: "chest", level: 1 },
				{ group: "shoulders", level: 1 },
				{ group: "biceps", level: 0.55 },
				{ group: "lats", level: 0.55 },
				{ group: "upper_back", level: 0.55 },
				{ group: "triceps", level: 0.25 },
				{ group: "quadriceps", level: 0.25 },
			],
			headline: { display: "275", unit: "lb" },
			legend: [{ label: "new best", value: "squat · Dec 12", hot: true }],
			caption: "Dec 16",
		},
		squat: {
			name: "hevy",
			title: "gym · squat",
			groups: [
				{ group: "quadriceps", level: 1 },
				{ group: "glutes", level: 0.55 },
				{ group: "hamstrings", level: 0.55 },
			],
			headline: { display: "275", unit: "lb" },
			stats: [{ label: "best set", display: "225 × 8" }],
			line: { points: BENCH.map((p) => ({ ...p, y: p.y + 50 })), from: "245", to: "275" },
			caption: "Sep 21 – Dec 13",
		},
	},
	"calendar@1": {
		/** The code tool's days: the last 4 weeks, busier days darker (quartiles), today on, the weekend to come. */
		codeDays: {
			name: "github",
			title: "GitHub · last 4 weeks",
			rows: [
				{ label: "Nov 23", cells: [{ state: "on", level: 0.67 }, { state: "on" }, { state: "on", level: 0.33 }, { state: "on" }, { state: "on", level: 0 }, { state: "on", level: 0.33 }, { state: "on", level: 0 }] },
				{ label: "Nov 30", cells: [{ state: "on" }, { state: "on", level: 0.67 }, { state: "on", level: 0.67 }, { state: "on", level: 0.33 }, { state: "on" }, { state: "on", level: 0 }, { state: "on", level: 0.33 }] },
				{ label: "Dec 7", cells: [{ state: "on", level: 0.33 }, { state: "on" }, { state: "on", level: 0.67 }, { state: "on" }, { state: "on", level: 0.67 }, { state: "on", level: 0 }, { state: "on", level: 0 }] },
				{ label: "Dec 14", cells: [{ state: "on", level: 0.67 }, { state: "on" }, { state: "on", level: 0.33 }, { state: "on", level: 0.67 }, { state: "on", level: 0 }, { state: "future" }, { state: "future" }] },
			],
			legend: [
				{ state: "on", label: "committed" },
				{ state: "miss", label: "nothing" },
			],
			stats: [
				{ label: "active days", display: "26 of 26" },
				{ label: "streak", display: "67 days" },
			],
			caption: "Nov 23 – Dec 20",
		},
		/** A season a row, a game a cell: won and lost marked, byes and games to come off. */
		softball: {
			name: "volo",
			title: "softball · seasons",
			columns: ["1", "2", "3", "4", "5", "6", "7", "8"],
			rows: [
				{
					label: "Sum '26",
					cells: [
						{ state: "on", mark: "W" },
						{ state: "miss", mark: "L" },
						{ state: "on", mark: "W" },
						{ state: "off" },
						{ state: "on", mark: "W" },
						{ state: "on", mark: "W" },
						{ state: "miss", mark: "L" },
						{ state: "on", mark: "W" },
					],
				},
				{
					label: "Fall '26",
					cells: [{ state: "miss", mark: "L" }, { state: "on", mark: "W" }, { state: "on", mark: "W" }, { state: "today" }, { state: "future" }, { state: "future" }, { state: "future" }, { state: "future" }],
				},
			],
			legend: [
				{ state: "on", label: "won" },
				{ state: "miss", label: "lost" },
			],
			stats: [{ label: "record", display: "7–3" }],
			caption: "Jun 4 – Dec 16",
		},
		/** Bike days: a week a row, each day as strong as its miles. */
		bike: {
			name: "bike",
			title: "bay wheels · last 3 weeks",
			rows: [
				{ label: "Nov 30", cells: [{ state: "on", level: 0.4 }, { state: "off" }, { state: "on", level: 1 }, { state: "off" }, { state: "on", level: 0.2 }, { state: "off" }, { state: "off" }] },
				{ label: "Dec 7", cells: [{ state: "on", level: 0.6 }, { state: "off" }, { state: "on", level: 0.3 }, { state: "off" }, { state: "on", level: 0.8 }, { state: "on", level: 0.1 }, { state: "off" }] },
				{ label: "Dec 14", cells: [{ state: "on", level: 0.5 }, { state: "off" }, { state: "today" }, { state: "future" }, { state: "future" }, { state: "future" }, { state: "future" }] },
			],
			legend: [{ state: "on", label: "rode" }],
			stats: [{ label: "rides", display: "9" }],
			caption: "Nov 30 – Dec 16",
		},
	},
	"list@1": {
		/** The code tool's projects: public repositories by days with a commit, linked, each one's last day. */
		codeProjects: {
			name: "github",
			title: "GitHub · projects, last 2 weeks",
			items: [
				{ label: "whois.timblin.io", value: "7 days", detail: "last Dec 17", href: "https://github.com/tatimblin/whois.timblin.io" },
				{ label: "sub-human", value: "4 days", detail: "last Dec 16", href: "https://github.com/tatimblin/sub-human" },
				{ label: "dotgrid", value: "1 day", detail: "last Dec 9", href: "https://github.com/tatimblin/dotgrid" },
			],
			caption: "Dec 4 – Dec 17",
		},
	},
	"stat@1": {
		/** The code tool's languages: the top one's share of public commits, the next two. */
		codeLanguages: {
			name: "github",
			title: "GitHub · languages, last year",
			display: "71%",
			value: 71,
			unit: "TypeScript",
			items: [
				{ label: "Swift", value: "14%" },
				{ label: "Shell", value: "6%" },
			],
			caption: "by commits, public repos",
			href: "https://github.com/tatimblin",
		},
	},
	"tally@1": {
		/** The code tool's count: a calendar week so far, its busiest day. */
		codeWeek: {
			name: "github",
			title: "github · this week",
			metric: "contributions",
			value: 23,
			display: "23",
			unit: { one: "contribution", other: "contributions" },
			window: { label: "this week", from: "2026-12-14", to: "2026-12-20", through: "2026-12-17", rolling: false, partial: true },
			exact: true,
			items: [
				{ label: "active days", value: "4" },
				{ label: "busiest day", value: "Dec 16 (11)" },
			],
		},
		/** A rolling 30 days against the 30 before, linked. */
		code30: {
			name: "github",
			title: "github · the last 30 days",
			metric: "contributions",
			value: 169,
			display: "169",
			unit: { one: "contribution", other: "contributions" },
			window: { label: "the last 30 days", from: "2026-11-18", to: "2026-12-17", through: "2026-12-17", rolling: true, partial: false },
			exact: true,
			compare: { label: "the 30 days before", value: 204, display: "204", delta: -35 },
			items: [{ label: "active days", value: "21" }],
			href: "https://github.com/tatimblin",
		},
		/** The softball tool's record over every season: a span across years. */
		softballRecord: {
			name: "volo",
			title: "softball · every season",
			metric: "record",
			value: 58,
			display: "58–27–1",
			unit: { one: "record", other: "record" },
			window: { label: "every season", from: "2022-06-07", to: "2026-12-15", through: "2026-12-15", rolling: false, partial: false },
			exact: true,
			items: [
				{ label: "seasons", value: "11" },
				{ label: "title", value: "1" },
				{ label: "finals", value: "7" },
				{ label: "run differential", value: "+450" },
			],
		},
	},
} satisfies { "card@1": Record<string, Frame>; "entries@1": Record<string, EntriesData>; "list@1": Record<string, ListData>; "stat@1": Record<string, StatData>; "series@1": Record<string, SeriesData>; "body@1": Record<string, BodyData>; "calendar@1": Record<string, CalendarData>; "tally@1": Record<string, z.input<typeof TallyData>> };
