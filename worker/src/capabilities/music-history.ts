// Tristan's listening history, from the scrobbler's every play, through the
// Data Worker's music history tools (src/sources/music.ts): a year wrapped
// (music_wrapped), one structured question (music_stats) and the year's
// moments (music_moments). Three capabilities of the music topic (partOf
// now_playing), so the opening doesn't change, each the source music to the
// verbs: wrapped and a count are stats, a top and the moments list. Only
// music_stats keeps a tool of its own, for first and last plays and an artist
// or song's top or count. The figures are the scrobbler's; this words them.
//
// The history may not reach back to what's asked (the Spotify export isn't
// imported yet): an answer with `complete` false says from when it counts,
// never "this year" for what is a few days of it.

import { z } from "zod";
import { list, stat, wrapped } from "@whois/chat-protocol/cards";
import type { Widget } from "@whois/chat-protocol/cards";
import { count, dayRange, listOf, longDate, mediumDate, monthLabel, shortDate } from "@whois/chat-protocol/format";
import { MOMENT_KINDS, STATS_METRICS, type MomentKind, type MusicEntry } from "@whois/domain/music";
import { prevMonth } from "@whois/domain/time";
import { defineCapability, none, ToolRefusal, type Next, type None } from "../core/capability";
import { musicMoments, musicStats, musicWrapped, type Moments, type StatsResult, type Wrapped } from "../sources/music";

/** The first year the tools take. */
const FIRST_YEAR = 2000;
const yearOf = (today: string) => Number(today.slice(0, 4));

/** "I only have my listening history since December 12, 2026". */
const onlySince = (start: string) => `I only have my listening history since ${longDate(start)}`;

const plays = (n: number) => `${count(n)} play${n === 1 ? "" : "s"}`;
/** "Nobody by Mitski". */
const byline = (e: { name: string; artist?: string }) => (e.artist ? `${e.name} by ${e.artist}` : e.name);
const pct = (share: number) => Math.round(share * 100);
/** 0 → "midnight", 13 → "1pm". */
const hourLabel = (h: number) => (h === 0 ? "midnight" : h === 12 ? "noon" : h < 12 ? `${h}am` : `${h - 12}pm`);
/** Every name, figure and day in an entry, for the facts. */
const entryFacts = (e: MusicEntry) => [e.name, ...(e.artist ? [e.artist] : []), e.plays, e.minutes];
/** "01 Mitski", the card's rank. */
const ranked = (e: { name: string }, i: number) => `${String(i + 1).padStart(2, "0")} ${e.name}`;

/** A verb's period or named span as a year and month (1–12): music_stats'
 *  span, null for all time (`all`, the usual). */
function spanOf(a: { period?: string | null; year?: number | null; month?: string | null }, today: string): { year: number | null; month: number | null } {
	const key = a.month ?? (a.period === "this_month" ? today.slice(0, 7) : a.period === "last_month" ? prevMonth(today.slice(0, 7)) : null);
	if (key) return { year: Number(key.slice(0, 4)), month: Number(key.slice(5)) };
	const y = yearOf(today);
	return { year: a.year ?? (a.period === "this_year" ? y : a.period === "last_year" ? y - 1 : null), month: null };
}
/** A stored year and month as the verb's span: a month, a year, or all time. */
const spanArgs = (q: { year: number | null; month?: number | null }) =>
	q.year === null ? { period: "all_time" } : q.month ? { month: `${q.year}-${String(q.month).padStart(2, "0")}` } : { year: q.year };
/** A verb's year, or this year (null): wrapped's and the moments' span. */
const yearAsked = (a: { period?: string | null; year?: number | null }, today: string) => a.year ?? (a.period === "last_year" ? yearOf(today) - 1 : null);
/** A year, or this year: wrapped's and the moments' span. */
const yearArgs = (q: { year: number | null }) => (q.year === null ? { period: "this_year" } : { year: q.year });

const yearField = (today: string, what: string) =>
	z
		.number()
		.int()
		.min(FIRST_YEAR)
		.max(yearOf(today))
		.nullable()
		.default(null)
		.describe(`${what}, as a number (2025); null for this year, worked out from today's date.`);

// --- music_wrapped -----------------------------------------------------------

export interface WrappedResult {
	w: Wrapped;
	/** When the history starts, for an answer that isn't the whole year. */
	start: string | null;
	/** The year is this one: "so far". */
	current: boolean;
}

/** "Since December 12, 2026", "In 2025", "So far in 2026": what the figures cover. */
function wrappedScope(r: WrappedResult): string {
	const { w } = r;
	if (!w.complete) return r.current ? `Since ${longDate(w.from)}` : `From ${longDate(w.from)} to ${longDate(w.through)}`;
	return r.current ? `So far in ${w.year}` : `In ${w.year}`;
}

export function wrappedText(r: WrappedResult): string {
	const { w } = r;
	const head = w.complete ? "" : `${onlySince(r.start ?? w.from)}, so this isn't all of ${w.year}. `;
	const top = w.top_artists[0];
	const song = w.top_tracks[0];
	const verb = r.current ? "is" : "was";
	// The card shows the minutes and plays: the takeaway is the top artist and song.
	if (top && song) return `${head}${wrappedScope(r)}, my top artist ${verb} ${top.name} and my top song ${byline(song)}.`;
	return `${head}${wrappedScope(r)} I${r.current ? "'ve" : ""} listened for ${count(w.minutes)} minutes over ${plays(w.plays)}.`;
}

/** The card's caption: what the figures cover when it isn't a whole, closed year. */
function wrappedCaption(r: WrappedResult): string | undefined {
	if (!r.w.complete) return `my listening history starts ${mediumDate(r.start ?? r.w.from)}`;
	return r.current ? `so far, through ${shortDate(r.w.through)}` : undefined;
}

export const musicWrappedCap = defineCapability({
	name: "music_wrapped",
	partOf: "now_playing",
	topic: "what he's listened to",
	hint: "what I listened to in a year",
	description:
		"A year of Tristan's Spotify listening, like Spotify Wrapped: minutes, plays, distinct artists, his top 5 artists and songs, the top album and the share after midnight. complete is false when his history starts after Jan 1 of the year: the figures then cover only from..through, and historyStart says where it starts: say from when it counts, never the whole year.",
	input: (today: string) => z.object({ year: yearField(today, "The year") }).strict(),
	source: "music",
	tool: false,
	verbs: {
		stats: {
			answers: "wrapped: a year of his Spotify listening like Spotify Wrapped, minutes, plays, artists, his top 5 artists and songs, the top album and the share after midnight (null: this year)",
			example: "what did you listen to this year?",
			takes: { metric: ["wrapped"], by: ["total"], period: ["this_year", "last_year"] },
			named: ["year"],
			in: (a, today) => ({ year: yearAsked(a, today) }),
			out: (q) => ({ metric: "wrapped", by: "total", ...yearArgs(q) }),
		},
	},
	trust: "third-party",
	sources: [musicWrapped],
	run: async ({ year }, ctx): Promise<WrappedResult | None> => {
		const y = year ?? yearOf(ctx.today);
		const w = await ctx.load(musicWrapped, { year: y });
		const start = w.complete ? null : (w.since ?? null);
		if (w.plays === 0) {
			if (w.complete) return none(`My listening history has no plays in ${y}.`, "No card: the history covers the year but has no plays in it.", [y]);
			if (w.since === null) return none("I don't have any listening history yet.", "No card: the listening history is empty.");
			// An older scrobbler doesn't say where the history starts.
			if (!start) return none(`My listening history has nothing from ${y}.`, "No card: the history has no plays in the year.", [y]);
			return none(
				`${onlySince(start)}, so I can't say what I listened to in ${y}.`,
				`No card: the history starts on ${start}, after ${y}.`,
				[y, start],
			);
		}
		return { w, start, current: y === yearOf(ctx.today) };
	},
	toModel: (r) => {
		if (!r) return null;
		if ("none" in r) return { note: r.note };
		const { w } = r;
		return {
			year: w.year,
			from: w.from,
			through: w.through,
			complete: w.complete,
			...(r.start ? { historyStart: r.start } : {}),
			minutes: w.minutes,
			plays: w.plays,
			artists: w.artists,
			...(w.complete ? { newArtists: w.new_artists } : {}),
			topArtists: w.top_artists,
			topTracks: w.top_tracks,
			topAlbum: w.top_album,
			lateNightPercent: pct(w.late_night_share),
			peakHour: w.peak_hour,
			...(w.complete
				? {}
				: { note: `The history starts on ${r.start ?? w.from}: these figures cover ${w.from} through ${w.through}, not all of ${w.year}.` }),
		};
	},
	facts: (r) => {
		if (!r) return [];
		const { w } = r;
		return [
			w.year,
			w.from,
			w.through,
			...(r.start ? [r.start] : []),
			w.minutes,
			w.plays,
			w.artists,
			w.new_artists,
			...w.top_artists.flatMap(entryFacts),
			...w.top_tracks.flatMap(entryFacts),
			...(w.top_album ? entryFacts(w.top_album) : []),
			pct(w.late_night_share),
			`${pct(w.late_night_share)}%`,
			...(w.peak_hour !== null ? [hourLabel(w.peak_hour)] : []),
		];
	},
	toText: (r) => (r ? wrappedText(r) : "I can't reach my listening history right now."),
	toWidget: (r) => {
		if (!r) return null;
		const { w } = r;
		const caption = wrappedCaption(r);
		return wrapped.make({
			name: "spotify",
			title: w.complete ? `spotify · ${w.year} wrapped` : `spotify · since ${mediumDate(r.start ?? w.from)}`,
			display: count(w.minutes),
			value: w.minutes,
			unit: "min",
			items: [
				{ label: "plays", value: count(w.plays) },
				{ label: "artists", value: count(w.artists) },
				// Before the history's start every artist is "new": left out.
				...(w.complete ? [{ label: "new", value: count(w.new_artists) }] : []),
			],
			artists: w.top_artists.map((e) => ({ name: e.name, plays: e.plays })),
			tracks: w.top_tracks.map((e) => ({ name: e.name, ...(e.artist ? { artist: e.artist } : {}), plays: e.plays })),
			...(w.top_album ? { album: { name: w.top_album.name, ...(w.top_album.artist ? { artist: w.top_album.artist } : {}), plays: w.top_album.plays } } : {}),
			lateNight: w.late_night_share,
			...(caption ? { caption } : {}),
		});
	},
	suggestions: [{ id: "music.wrapped", label: "what did you listen to this year?", input: {} }],
	// "what did you listen to in 2025?": free, like the suggestion, for any
	// year the tool takes; one before the history answers so.
	templates: [
		{
			id: "music.year",
			parse: (q) => {
				if (/^what did you listen to this year$/i.test(q)) return {};
				const m = /^what did you listen to in (\d{4})$/i.exec(q);
				return m ? { year: Number(m[1]) } : null;
			},
		},
	],
	// After a year: who was new, the longest streak, late nights, the top
	// songs of the year before.
	followups: ({ year }, _r, today) => {
		const y = year ?? yearOf(today);
		const these = y === yearOf(today) ? "this year" : `in ${y}`;
		return [
			{ label: `who did you discover ${these}?`, tool: "music_moments", input: { ...(year ? { year } : {}), kinds: ["discoveries"] } },
			{ label: `what was your longest streak ${these}?`, tool: "music_moments", input: { ...(year ? { year } : {}), kinds: ["streaks"] } },
			{ label: "how much do you listen late at night?", tool: "music_moments", input: { kinds: ["late_night"] } },
			...(y - 1 >= FIRST_YEAR ? [{ label: `top songs in ${y - 1}?`, tool: "music_stats", input: { metric: "top", kind: "track", year: y - 1 } }] : []),
		];
	},
});

// --- music_stats -------------------------------------------------------------

type StatsInput = { metric: (typeof STATS_METRICS)[number]; kind: "artist" | "track" | "album" | "total"; year: number | null; month: number | null; artist: string | null; track: string | null; limit: number };

export interface StatsAnswer {
	q: StatsInput;
	r: StatsResult;
	start: string | null;
}

const KIND_PLURAL = { artist: "artists", track: "songs", album: "albums", total: "plays" } as const;

/** The period the input names: "all", "2025", "2025-03". */
const periodKey = (q: Pick<StatsInput, "year" | "month">) => (q.year === null ? "all" : q.month === null ? String(q.year) : `${q.year}-${String(q.month).padStart(2, "0")}`);
/** "in 2025", "in March 2025", "ever". */
const periodWords = (key: string) => (key === "all" ? "ever" : key.length === 4 ? `in ${key}` : `in ${monthLabel(key)}`);
/** "The Shins", "New Slang by The Shins": what a filter names. */
const filterName = (q: StatsInput) => (q.track ? byline({ name: q.track, ...(q.artist ? { artist: q.artist } : {}) }) : (q.artist ?? ""));

export function statsText({ q, r, start }: StatsAnswer): string {
	const scope = periodWords(periodKey(q));
	const partial = !r.complete && start ? `${onlySince(start)}, so this counts from then. ` : "";
	const what = filterName(q);
	if (q.metric === "top") {
		const rows = r.rows ?? [];
		const things = `${what ? `${what} ` : ""}${KIND_PLURAL[q.kind]}`;
		if (!rows.length)
			return !r.complete && start ? `${onlySince(start)}, so I can't say what my top ${things} were ${scope}.` : `I didn't play any ${things} ${scope}.`;
		return `${partial}My top ${things} ${scope}: ${rows.map((e, i) => `${i + 1}. ${byline(e)} (${plays(e.plays)})`).join(", ")}.`;
	}
	if (q.metric === "count") {
		const n = r.plays ?? 0;
		if (n === 0 && !r.complete && start) return `${onlySince(start)}, so I can't count ${what || "my listening"} ${scope}.`;
		if (q.kind === "total" && !what) return `${partial}${scope === "ever" ? "All told" : scope[0]!.toUpperCase() + scope.slice(1)} I listened for ${count(r.minutes ?? 0)} minutes over ${plays(n)}.`;
		return `${partial}I played ${what || `${KIND_PLURAL[q.kind]}`} ${count(n)} time${n === 1 ? "" : "s"} ${scope}, ${count(r.minutes ?? 0)} minutes in all.`;
	}
	const heard = q.metric === "first" ? r.first : r.last;
	const did = q.metric === "first" ? "first heard" : "last played";
	if (!heard) return `I can't find ${what || `any ${KIND_PLURAL[q.kind]}`} in my listening history ${scope === "ever" ? "" : `${scope} `}`.trim() + ".";
	const far = q.metric === "first" && !r.complete && start ? ` That's as far back as my history goes: it starts on ${longDate(start)}.` : "";
	return `I ${did} ${byline(heard)} on ${longDate(heard.day)}.${far}`;
}

/** list(music)'s sorts, as the kind a top ranks. */
const TOP_KINDS = { top_artists: "artist", top_songs: "track", top_albums: "album" } as const;
/** The spans a top or count takes. */
const STATS_PERIODS = ["this_month", "last_month", "this_year", "last_year", "all_time"];
/** A top or count of everything: the verbs', not the tool's. */
const unfiltered = (q: StatsInput) => (q.metric === "top" || q.metric === "count") && !q.artist && !q.track;

/** Its input, its years up to `maxYear` (the tool's has none: its schema
 *  doesn't change with the date). */
const statsInput = (maxYear: number) =>
	z
		.object({
			metric: z.enum(STATS_METRICS).describe("\"top\", \"count\", \"first\" or \"last\"."),
			kind: z.enum(["artist", "track", "album", "total"]).describe("What to rank or count: artist, track (songs), album; \"total\" only with count."),
			year: z
				.number()
				.int()
				.min(FIRST_YEAR)
				.max(maxYear)
				.nullable()
				.default(null)
				.describe("The year, as a number, worked out from today's date for \"this year\" or \"last year\"; null for all time."),
			month: z.number().int().min(1).max(12).nullable().default(null).describe("A month of the year, 1 to 12; null for the whole year. Needs a year."),
			artist: z.string().min(1).max(200).nullable().default(null).describe("Only this artist, by name; null for any."),
			track: z.string().min(1).max(200).nullable().default(null).describe("Only this song, by name; null for any."),
			limit: z.number().int().min(1).max(20).default(5).describe("How many rows for \"top\", 1 to 20; 5 unless asked."),
		})
		.strict();

export const musicStatsCap = defineCapability({
	name: "music_stats",
	partOf: "now_playing",
	topic: "what he's listened to",
	hint: "what I've listened to",
	description:
		"One artist or song in Tristan's Spotify history, or his first play. metric \"first\"/\"last\": the first or last time he heard an artist or song (a filter), or the first ever (none). \"top\" or \"count\" with an artist or track filter: that artist's top songs, or how many plays and minutes of one artist or song. A top or count of everything is list or stats(music). The period is a year, a month of a year, or all time (year null). artist and track filter by name, as Spotify writes it. complete is false when the history starts after the period does: say from when it counts.",
	input: (today: string) => statsInput(yearOf(today)),
	source: "music",
	tool: statsInput(9999).refine((q) => !unfiltered(q as StatsInput), "a top or count of everything is list or stats(music)"),
	verbs: {
		list: {
			answers: "top_artists, top_songs or top_albums: his most played, ranked by plays (null: all time; up to 20)",
			example: "top songs in 2025?",
			takes: { sort: Object.keys(TOP_KINDS), period: STATS_PERIODS },
			named: ["month", "year"],
			in: (a, today) => ({ metric: "top" as const, kind: TOP_KINDS[a.sort as keyof typeof TOP_KINDS], ...spanOf(a, today), ...(a.limit ? { limit: a.limit } : {}) }),
			out: (q) => (unfiltered(q) && q.metric === "top" && q.kind !== "total" ? { sort: `top_${q.kind === "track" ? "song" : q.kind}s`, ...spanArgs(q), limit: q.limit } : null),
		},
		stats: {
			answers: "plays total: how many plays and minutes he listened (null: all time)",
			example: "how much music have you listened to this year?",
			takes: { metric: ["plays"], by: ["total"], period: STATS_PERIODS },
			named: ["month", "year"],
			in: (a, today) => ({ metric: "count" as const, kind: "total" as const, ...spanOf(a, today) }),
			out: (q) => (unfiltered(q) && q.metric === "count" && q.kind === "total" ? { metric: "plays", by: "total", ...spanArgs(q) } : null),
		},
	},
	trust: "third-party",
	sources: [musicStats],
	run: async (q, ctx): Promise<StatsAnswer | None> => {
		if (q.month !== null && q.year === null) throw new ToolRefusal("month needs a year.");
		if (q.kind === "total" && q.metric !== "count") throw new ToolRefusal('kind "total" goes only with metric "count".');
		const r = await ctx.load(musicStats, {
			metric: q.metric,
			kind: q.kind,
			period: periodKey(q),
			...(q.artist ? { artist: q.artist } : {}),
			...(q.track ? { track: q.track } : {}),
			...(q.metric === "top" ? { limit: q.limit } : {}),
		});
		const start = r.complete ? null : (r.since ?? null);
		return { q, r, start };
	},
	toModel: (a) => {
		if (!a) return null;
		if ("none" in a) return { note: a.note };
		return {
			...a.r,
			...(a.start ? { historyStart: a.start } : {}),
			...(a.r.complete ? {} : { note: `The history starts on ${a.start ?? a.r.from}, after the period does: the figures count from then.` }),
		};
	},
	facts: (a) => {
		if (!a) return [];
		const { r } = a;
		return [
			r.from,
			r.to,
			...(a.start ? [a.start] : []),
			...(a.q.year ? [a.q.year] : []),
			...(r.rows ?? []).flatMap(entryFacts),
			...(r.plays !== undefined ? [r.plays] : []),
			...(r.minutes !== undefined ? [r.minutes] : []),
			...[r.first, r.last].flatMap((h) => (h ? [h.day, h.name, ...(h.artist ? [h.artist] : [])] : [])),
		];
	},
	toText: (a) => (a ? statsText(a) : "I can't reach my listening history right now."),
	toWidget: (a) => {
		if (!a) return null;
		const { q, r } = a;
		const key = periodKey(q);
		const when = key === "all" ? "all time" : key.length === 4 ? key : monthLabel(key);
		const caption = !r.complete && a.start ? `my listening history starts ${mediumDate(a.start)}` : undefined;
		const what = filterName(q);
		if (q.metric === "top") {
			const rows = r.rows ?? [];
			if (!rows.length) return null;
			return list.make({
				name: "spotify",
				title: `spotify · top ${what ? `${what} ` : ""}${KIND_PLURAL[q.kind]} · ${when}`,
				items: rows.map((e, i) => ({ label: ranked(e, i), value: plays(e.plays), ...(e.artist ? { detail: e.artist } : {}) })),
				...(caption ? { caption } : {}),
			});
		}
		if (q.metric === "count") {
			if (!r.plays && !r.complete) return null;
			return stat.make({
				name: "spotify",
				title: `spotify · ${what || "listening"} · ${when}`,
				display: count(r.plays ?? 0),
				value: r.plays ?? 0,
				unit: "plays",
				items: [{ label: "minutes", value: count(r.minutes ?? 0) }],
				...(caption ? { caption } : {}),
			});
		}
		const heard = q.metric === "first" ? r.first : r.last;
		if (!heard) return null;
		return stat.make({
			name: "spotify",
			title: `spotify · ${q.metric === "first" ? "first heard" : "last played"}`,
			display: heard.name,
			caption: [heard.artist, mediumDate(heard.day)].filter(Boolean).join(" · "),
		});
	},
	suggestions: [],
	examples: ["top songs in 2025?", "when did you first hear The Shins?"],
	// "top songs in 2025?", "top artists in March 2026?": free.
	templates: [
		{
			id: "music.top",
			parse: (q) => {
				const m = /^(?:what were your )?top (artists|songs|albums) in (?:([a-z]+) )?(\d{4})$/i.exec(q);
				if (!m) return null;
				const kind = ({ artists: "artist", songs: "track", albums: "album" } as const)[m[1]!.toLowerCase() as "artists"];
				const month = m[2] ? MONTHS.indexOf(m[2].toLowerCase()) + 1 : null;
				if (month === 0) return null;
				return { metric: "top" as const, kind, year: Number(m[3]), ...(month ? { month } : {}) };
			},
		},
	],
	followups: (q, _a, today) => {
		const y = q.year ?? yearOf(today);
		return [
			...(q.metric === "top" && q.kind === "track" && !q.month ? [{ label: `top artists in ${y}?`, input: { metric: "top" as const, kind: "artist" as const, year: y } }] : []),
			{ label: `what did you listen to in ${y}?`, tool: "music_wrapped", input: { year: y } },
		];
	},
});

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

// --- music_moments -----------------------------------------------------------

export interface MomentsResult {
	m: Moments;
	kinds: MomentKind[];
	start: string | null;
	current: boolean;
}

/** The moments that mean nothing before the history reaches back: every
 *  artist is a discovery, no one has been away. */
const NEEDS_HISTORY: MomentKind[] = ["discoveries", "comebacks"];

/** "this year", "in 2025". */
const yearWords = (r: MomentsResult) => (r.current ? "this year" : `in ${r.m.year}`);

/** "March 3" in the moments' own year, else "March 3, 2025": the cards say
 *  the year once, in their titles. */
const inYear = (day: string, year: number) => (day.startsWith(`${year}-`) ? longDate(day).replace(/, \d{4}$/, "") : longDate(day));

/** One sentence per moment asked, in the order asked. */
export function momentsText(r: MomentsResult): string {
	const { m } = r;
	const out: string[] = [];
	const start = r.start ?? m.from;
	if (!m.complete) out.push(`${onlySince(start)}, so this isn't all of ${m.year}.`);
	for (const k of r.kinds) {
		if (!m.complete && NEEDS_HISTORY.includes(k)) {
			out.push(k === "discoveries" ? "I can't tell who's new to me until the rest of my history is in." : "I can't tell who came back until the rest of my history is in.");
			continue;
		}
		if (k === "discoveries") {
			const d = m.discoveries ?? [];
			out.push(d.length ? `New to me ${yearWords(r)}: ${listOf(d.map((x) => `${x.name} (${plays(x.plays)}, first on ${shortDate(x.first_day)})`))}.` : `I didn't find anyone new ${yearWords(r)}.`);
		} else if (k === "streaks") {
			const s = m.streaks?.[0];
			out.push(s ? `My longest streak ${yearWords(r)} was ${s.name}, ${s.days} days in a row from ${inYear(s.from, m.year)} to ${inYear(s.to, m.year)}.` : `I had no streaks ${yearWords(r)}.`);
		} else if (k === "obsession") {
			const o = m.obsession;
			out.push(
				o
					? `My biggest obsession ${yearWords(r)} was ${byline({ name: o.track, artist: o.artist })}: ${plays(o.plays)} the week of ${inYear(o.week_of, m.year)}, ${pct(o.share)}% of everything I played that week.`
					: `No one song took over a week ${yearWords(r)}.`,
			);
		} else if (k === "comebacks") {
			const c = m.comebacks ?? [];
			out.push(c.length ? `Back ${yearWords(r)}: ${listOf(c.map((x) => `${x.name} after ${count(x.gap_days)} days away`))}.` : `No one came back after a long gap ${yearWords(r)}.`);
		} else {
			const l = m.late_night;
			out.push(
				l
					? `${pct(l.share)}% of my listening ${yearWords(r)} was after midnight${l.peak_hour !== null ? `, and I listen most around ${hourLabel(l.peak_hour)}` : ""}.`
					: `I can't see my late nights ${yearWords(r)}.`,
			);
		}
	}
	return out.join(" ");
}

function momentWidgets(r: MomentsResult): Widget[] {
	const { m } = r;
	const caption = m.complete ? undefined : `my listening history starts ${mediumDate(r.start ?? m.from)}`;
	const cap = caption ? { caption } : {};
	const out: Widget[] = [];
	for (const k of r.kinds) {
		if (!m.complete && NEEDS_HISTORY.includes(k)) continue;
		if (k === "discoveries" && m.discoveries?.length)
			out.push(
				list.make({
					name: "spotify",
					title: `spotify · discovered in ${m.year}`,
					items: m.discoveries.map((d) => ({ label: d.name, value: plays(d.plays), detail: `first ${shortDate(d.first_day)}` })),
					...cap,
				}),
			);
		if (k === "streaks" && m.streaks?.length) {
			const [top, ...rest] = m.streaks;
			out.push(
				stat.make({
					name: "spotify",
					title: `spotify · longest streak · ${m.year}`,
					display: String(top!.days),
					value: top!.days,
					unit: top!.days === 1 ? "day" : "days",
					...(rest.length ? { items: rest.slice(0, 4).map((s) => ({ label: s.name, value: `${s.days} days` })) } : {}),
					caption: `${top!.name}, ${dayRange(top!.from, top!.to)}${caption ? `; ${caption}` : ""}`,
				}),
			);
		}
		if (k === "obsession" && m.obsession) {
			const o = m.obsession;
			out.push(
				stat.make({
					name: "spotify",
					title: `spotify · obsession · ${m.year}`,
					display: o.track,
					items: [
						{ label: "plays", value: count(o.plays) },
						{ label: "of the week", value: `${pct(o.share)}%` },
					],
					caption: `${o.artist} · week of ${shortDate(o.week_of)}`,
				}),
			);
		}
		if (k === "comebacks" && m.comebacks?.length)
			out.push(
				list.make({
					name: "spotify",
					title: `spotify · comebacks in ${m.year}`,
					items: m.comebacks.map((c) => ({ label: c.name, value: `${count(c.gap_days)} days away`, detail: `back ${shortDate(c.back_day)}, ${plays(c.plays_after)}` })),
					...cap,
				}),
			);
		if (k === "late_night" && m.late_night)
			out.push(
				stat.make({
					name: "spotify",
					title: `spotify · late nights · ${m.year}`,
					display: String(pct(m.late_night.share)),
					value: pct(m.late_night.share),
					unit: "%",
					...(m.late_night.peak_hour !== null ? { items: [{ label: "peak hour", value: hourLabel(m.late_night.peak_hour) }] } : {}),
					caption: `of my listening, midnight to 5am${caption ? `; ${caption}` : ""}`,
				}),
			);
	}
	return out;
}

/** The questions that ask for one moment, by kind: "this year" and "in 2025". */
const MOMENT_QUESTIONS: Record<MomentKind, (these: string) => string> = {
	discoveries: (t) => `who did you discover ${t}?`,
	streaks: (t) => `what was your longest streak ${t}?`,
	obsession: (t) => `what was your obsession ${t}?`,
	comebacks: (t) => `any comebacks ${t}?`,
	late_night: () => "how much do you listen late at night?",
};

/** Each moment's question as typed (lowercased, no "?"): the year, when
 *  named, is group 2. */
const MOMENT_TEMPLATES: [MomentKind, RegExp][] = [
	["discoveries", /^who did you discover (this year|in (\d{4}))$/i],
	["streaks", /^what was your longest streak(?: (this year|in (\d{4})))?$/i],
	["obsession", /^what was your obsession (this year|in (\d{4}))$/i],
	["comebacks", /^any comebacks (this year|in (\d{4}))$/i],
	["late_night", /^how much do you listen late at night()()$/i],
];

export const musicMomentsCap = defineCapability({
	name: "music_moments",
	partOf: "now_playing",
	topic: "what he's listened to",
	hint: "my year in music",
	description:
		"The moments of a year of Tristan's Spotify listening: discoveries (artists first heard that year, with 5+ plays), streaks (the most days in a row he played an artist), obsession (the week one song took the biggest share of his plays), comebacks (artists back after 180+ days away) and late_night (the share of minutes from midnight to 5am, and his peak hour). Ask for the kinds the question is about. complete is false when his history starts after Jan 1: then the figures count from historyStart, and discoveries and comebacks can't be told.",
	input: (today: string) =>
		z
			.object({
				year: yearField(today, "The year"),
				kinds: z.array(z.enum(MOMENT_KINDS)).min(1).max(MOMENT_KINDS.length).default([...MOMENT_KINDS]).describe("Which moments: the ones the question asks about."),
				limit: z.number().int().min(1).max(10).default(3).describe("How many of each list, 1 to 10; 3 unless asked."),
			})
			.strict(),
	source: "music",
	// Every kind: the verb doesn't pick them (its questions, templates, still do).
	tool: false,
	verbs: {
		list: {
			answers: "moments: a year's discoveries (artists new to him), longest streaks, his obsession (the week one song took over), comebacks and late nights (null: this year)",
			example: "who did you discover this year?",
			takes: { sort: ["moments"], period: ["this_year", "last_year"] },
			named: ["year"],
			in: (a, today) => ({ year: yearAsked(a, today), ...(a.limit ? { limit: Math.min(a.limit, 10) } : {}) }),
			out: (q) => ({ sort: "moments", ...yearArgs(q), limit: q.limit }),
		},
	},
	trust: "third-party",
	sources: [musicMoments],
	run: async ({ year, kinds, limit }, ctx): Promise<MomentsResult> => {
		const m = await ctx.load(musicMoments, { ...(year ? { year } : {}), kinds: kinds.join(","), limit });
		const start = m.complete ? null : (m.since ?? null);
		return { m, kinds, start, current: m.year === yearOf(ctx.today) };
	},
	toModel: (r) => {
		if (!r) return null;
		const { m } = r;
		return {
			...m,
			...(m.late_night ? { late_night: { percent: pct(m.late_night.share), peak_hour: m.late_night.peak_hour } } : {}),
			...(r.start ? { historyStart: r.start } : {}),
			...(m.complete
				? {}
				: {
						note: `The history starts on ${r.start ?? m.from}: everything counts from then, not all of ${m.year}. Discoveries and comebacks can't be told yet.`,
					}),
		};
	},
	facts: (r) => {
		if (!r) return [];
		const { m } = r;
		const days = (a: string, b: string) => [a, b];
		return [
			m.year,
			m.from,
			m.to,
			...(r.start ? [r.start] : []),
			...(m.discoveries ?? []).flatMap((d) => [d.name, d.plays, d.minutes, d.first_day]),
			...(m.streaks ?? []).flatMap((s) => [s.name, s.days, `${s.days} days`, ...days(s.from, s.to)]),
			...(m.obsession ? [m.obsession.track, m.obsession.artist, m.obsession.plays, m.obsession.week_of, pct(m.obsession.share), `${pct(m.obsession.share)}%`] : []),
			...(m.comebacks ?? []).flatMap((c) => [c.name, c.gap_days, `${c.gap_days} days`, c.back_day, c.plays_after]),
			...(m.late_night ? [pct(m.late_night.share), `${pct(m.late_night.share)}%`, ...(m.late_night.peak_hour !== null ? [hourLabel(m.late_night.peak_hour)] : [])] : []),
		];
	},
	toText: (r) => (r ? momentsText(r) : "I can't reach my listening history right now."),
	toWidget: (r) => (r ? momentWidgets(r) : null),
	suggestions: [],
	examples: ["who did you discover this year?", "what was your longest streak this year?", "how much do you listen late at night?"],
	// "who did you discover this year?", "… in 2025?", "what was your
	// longest streak?", "how much do you listen late at night?": free.
	templates: [
		{
			id: "music.moment",
			parse: (q) => {
				for (const [kind, re] of MOMENT_TEMPLATES) {
					const m = re.exec(q);
					if (m) return { ...(m[2] ? { year: Number(m[2]) } : {}), kinds: [kind] };
				}
				return null;
			},
		},
	],
	// After one moment: the next ones not yet asked, then the year wrapped.
	followups: ({ year, kinds }) => {
		const these = year ? `in ${year}` : "this year";
		const rest = MOMENT_KINDS.filter((k) => !kinds.includes(k) && k !== "comebacks");
		return [
			// Late nights are asked without a year.
			...rest.map((k): Next => ({ label: MOMENT_QUESTIONS[k](these), input: { ...(year && k !== "late_night" ? { year } : {}), kinds: [k] } })),
			year ? { label: `what did you listen to in ${year}?`, tool: "music_wrapped", input: { year } } : "music.wrapped",
		];
	},
});
