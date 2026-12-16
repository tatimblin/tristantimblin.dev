// A valid payload of every card kind, by `kind@v`: `full` carries the
// optional fields a real card does, `minimal` only what the schema
// requires. The conformance suite (conformance.test.ts) holds every kind in
// CARDS to them, so a new kind isn't done until it has both.

import type { z } from "zod";
import type { FilmData } from "./film";
import type { ListData } from "./list";
import type { QuoteLineData } from "./quote";
import type { StatData } from "./stat";
import type { TallyData } from "./tally";
import type { PromptData } from "./prompt";
import type { ThemeData } from "./theme";
import type { TrackData } from "./track";
import type { WrappedData } from "./wrapped";

interface Fixture<T> {
	full: T;
	minimal: T;
}

export const FIXTURES = {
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
	"quote@2": {
		full: {
			name: "posts",
			title: "txt / 001 · The workbench",
			text: "Hacked-together tools have a knack for enduring, and a dashboard nobody owns is the one everybody opens.",
			post: "No Honey, We Have a Dashboard at Home",
			date: "2023-05-22",
			slug: "no-honey-we-have-a-dashboard-at-home",
			anchor: "the-workbench",
			href: "https://tristantimblin.dev/txt/no-honey-we-have-a-dashboard-at-home/#the-workbench",
		},
		minimal: {
			title: "txt / 001",
			text: "Hacked-together tools have a knack for enduring.",
			post: "No Honey, We Have a Dashboard at Home",
			date: "2023-05-22",
			slug: "no-honey-we-have-a-dashboard-at-home",
			href: "https://tristantimblin.dev/txt/no-honey-we-have-a-dashboard-at-home/",
		},
	} satisfies Fixture<QuoteLineData>,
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
	"theme@1": {
		full: { preset: "night", shared: true, expiresAt: 1797292800000 },
		minimal: { preset: "paper" },
	} satisfies Fixture<z.input<typeof ThemeData>>,
	"prompt@1": {
		full: { style: "rainbow", shared: true, expiresAt: 1797292800000 },
		minimal: { style: "lean" },
	} satisfies Fixture<z.input<typeof PromptData>>,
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
} satisfies Record<string, Fixture<unknown>>;
