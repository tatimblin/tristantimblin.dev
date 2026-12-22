// Tristan's listening history, from the scrobbler's every play, through the
// Data Worker's music history tools (src/sources/music.ts): a year wrapped
// (music_wrapped), a top or a count of plays (music_stats) and the year's
// moments (music_moments). Three capabilities of the music topic (partOf
// now_playing), so the opening doesn't change, each the source music to the
// verbs: wrapped and a count are stats, a top and the moments list. The
// figures are the scrobbler's; this words them.
//
// The history may not reach back to what's asked (the Spotify export isn't
// imported yet): an answer with `complete` false says from when it counts,
// never "this year" for what is a few days of it.
//
// Lists are drawn with their covers and artist photos when the scrobbler
// has them, each title linked to Spotify. The model reads neither: `plain`
// takes the images and links off what it's given.

import { card, type Widget } from "@whois/chat-protocol/cards";
import { albumArt } from "@whois/chat-protocol/cards/track";
import { lateNightLine, wrappedLines, wrappedLists } from "@whois/chat-protocol/cards/wrapped";
import type { FigurePart } from "@whois/chat-protocol/parts/figure";
import type { Row, RowsPart } from "@whois/chat-protocol/parts/rows";
import { count, dayRange, listOf, longDate, mediumDate, monthLabel, shortDate } from "@whois/chat-protocol/format";
import { MOMENT_KINDS, type MomentKind, type MusicEntry } from "@whois/domain/music";
import { prevMonth } from "@whois/domain/time";
import { defineCapability, none, VERB_INPUT, type None, type VerbCall, type VerbInput } from "../core/capability";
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

/** An entry less its images and link: what the model reads. */
const plain = <T extends Pick<MusicEntry, "album_images" | "artist_images" | "url">>({ album_images: _a, artist_images: _p, url: _u, ...e }: T) => e;

/** A row, with the picture and the Spotify page it may be drawn with. */
type Pictured = { row: Row; images?: MusicEntry["album_images"]; url?: string };

/** The most rows drawn with pictures: a longer list stays dense. */
const MAX_PICTURED = 10;

/** A link to Spotify, and nowhere else. */
const isSpotify = (u?: string): u is string => !!u && URL.canParse(u) && new URL(u).origin === "https://open.spotify.com";

/** The rows with their pictures, each linked to Spotify, when the list is
 *  short enough and any has one (an empty slot where a row has none); else
 *  dense, with neither. */
function rowsPart(items: Pictured[]): RowsPart {
	// Drawn 40px wide, a lone row 128px: twice that for a 2x screen, at least.
	const min = items.length === 1 ? 256 : 128;
	const art = items.length <= MAX_PICTURED ? items.map(({ images }) => albumArt(images?.[0]?.url, images, min)) : [];
	if (!art.some(Boolean)) return { type: "rows", source: "music", rows: items.map((x) => x.row) };
	const rows = items.map(({ row, url }, i): Row => ({ ...row, ...(isSpotify(url) ? { href: url } : {}), ...(art[i] ? { media: { src: art[i], ratio: 1 } } : {}) }));
	return { type: "rows", source: "music", form: "images", rows };
}

/** A card of rows: a top, the discoveries, the comebacks. */
const rowsCard = (title: string, items: Pictured[], caption?: string) =>
	card.make({ name: "spotify", title, parts: [rowsPart(items)], ...(caption ? { caption } : {}) });

/** A top's rows: "01 New Slang", its plays, a song's or album's artist. An
 *  artist's picture is their own, never a cover. */
const topRows = (kind: StatsInput["kind"], entries: MusicEntry[]): Pictured[] =>
	entries.map((e, i) => ({
		row: { title: ranked(e, i), value: plays(e.plays), ...(e.artist ? { detail: e.artist } : {}) },
		images: kind === "artist" ? e.artist_images : e.album_images,
		url: e.url,
	}));

/** A card of one figure: the plays, a streak, the obsession, the late nights. */
const figureCard = (title: string, f: Omit<FigurePart, "type" | "source">) => card.make({ name: "spotify", title, parts: [{ type: "figure", source: "music", ...f }] });

/** A verb's span. */
type Span = { period?: string | null; year?: number | null; month?: string | null };
const spanIn = (q: VerbCall): Span => (q.verb === "list" || q.verb === "stats" ? q : {});

/** A verb's period or named span as a year and month (1–12): music_stats'
 *  span, null for all time (`all`, the usual). */
function spanOf(a: Span, today: string): { year: number | null; month: number | null } {
	const key = a.month ?? (a.period === "this_month" ? today.slice(0, 7) : a.period === "last_month" ? prevMonth(today.slice(0, 7)) : null);
	if (key) return { year: Number(key.slice(0, 4)), month: Number(key.slice(5)) };
	const y = yearOf(today);
	return { year: a.year ?? (a.period === "this_year" ? y : a.period === "last_year" ? y - 1 : null), month: null };
}
/** A verb's year, or this year (null): wrapped's and the moments' span. */
const yearAsked = (a: Span, today: string) => a.year ?? (a.period === "last_year" ? yearOf(today) - 1 : null);

/** A year (by name, or a month's) the history can't have yet. */
const toCome = ({ year, month }: Span, today: string) => {
	const y = year ?? (month ? Number(month.slice(0, 4)) : null);
	return y !== null && y > yearOf(today) ? `year: Too big: expected number to be <=${yearOf(today)}` : undefined;
};

/** The questions' inputs: a year wrapped, a moment (the year's, or this
 *  year's), a top. */
const wrappedInput = (year?: number | null): VerbCall => ({ verb: "stats", metric: "wrapped", by: "total", ...(year ? { year } : {}) });
const momentInput = (sort: string, year?: number | null): VerbCall => ({ verb: "list", sort, ...(year ? { year } : {}) });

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

/** The year's top artist, song and album as one list, when any has a
 *  picture; null when none does (the card then ranks the top fives). */
function wrappedTops(w: Wrapped): RowsPart | null {
	const top = (lead: string, e: MusicEntry | null | undefined, images: MusicEntry["album_images"]): Pictured[] =>
		e ? [{ row: { title: e.name, lead, value: plays(e.plays), ...(e.artist ? { detail: e.artist } : {}) }, images, url: e.url }] : [];
	const [artist, song, album] = [w.top_artists[0], w.top_tracks[0], w.top_album];
	const part = rowsPart([...top("top artist", artist, artist?.artist_images), ...top("top song", song, song?.album_images), ...top("top album", album, album?.album_images)]);
	return part.form === "images" ? part : null;
}

export const musicWrappedCap = defineCapability({
	name: "music_wrapped",
	partOf: "now_playing",
	topic: "what he's listened to",
	description:
		"A year of Tristan's Spotify listening, like Spotify Wrapped: minutes, plays, distinct artists, his top 5 artists and songs, the top album and the share after midnight. complete is false when his history starts after Jan 1 of the year: the figures then cover only from..through, and historyStart says where it starts: say from when it counts, never the whole year.",
	input: VERB_INPUT,
	source: "music",
	tool: false,
	verbs: {
		stats: {
			answers: "wrapped: a year of his Spotify listening like Spotify Wrapped, minutes, plays, artists, his top 5 artists and songs, the top album and the share after midnight (no period: this year)",
			example: "what did you listen to this year?",
			takes: { metric: ["wrapped"], by: ["total"], period: ["this_year", "last_year"] },
			named: ["year"],
			usual: { period: "this_year" },
			check: toCome,
		},
	},
	trust: "third-party",
	sources: [musicWrapped],
	run: async (q, ctx): Promise<WrappedResult | None> => {
		const y = yearAsked(spanIn(q), ctx.today) ?? yearOf(ctx.today);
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
			topArtists: w.top_artists.map(plain),
			topTracks: w.top_tracks.map(plain),
			topAlbum: w.top_album && plain(w.top_album),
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
		// The minutes, then the top artist, song and album with their
		// pictures, or with none the top fives: one set, drawn together (PR 4's
		// default set); the late nights (and the album, not pictured) under them.
		const tops = wrappedTops(w);
		const lines = [...(tops ? [lateNightLine(w.late_night_share)] : wrappedLines({ album: w.top_album ?? undefined, lateNight: w.late_night_share })), ...(caption ? [caption] : [])];
		return card.make({
			name: "spotify",
			title: w.complete ? `spotify · ${w.year} wrapped` : `spotify · since ${mediumDate(r.start ?? w.from)}`,
			parts: [
				{
					type: "figure",
					source: "music",
					display: count(w.minutes),
					value: w.minutes,
					unit: "min",
					stats: [
						{ label: "plays", value: count(w.plays) },
						{ label: "artists", value: count(w.artists) },
						// Before the history's start every artist is "new": left out.
						...(w.complete ? [{ label: "new", value: count(w.new_artists) }] : []),
					],
				},
				...(tops
					? [tops]
					: wrappedLists({ artists: w.top_artists, tracks: w.top_tracks }).map(({ label, rows }) => ({ type: "rows" as const, source: "music", label, rows: rows.map(({ label, ...r }) => ({ title: label, ...r })) }))),
			],
			...(lines.length ? { caption: lines } : {}),
		});
	},
	// The set, or one of its lists alone: who, or which songs.
	offers: ({ w, start }) => {
		const year = w.complete ? String(w.year) : `since ${mediumDate(start ?? w.from)}`;
		const lists = [
			{ label: "top artists", rows: topRows("artist", w.top_artists) },
			{ label: "top songs", rows: topRows("track", w.top_tracks) },
		].filter((l) => l.rows.length);
		return {
			key: "wrapped",
			label: `minutes, ${wrappedTops(w) ? "top artist, song and album" : "top artists and songs"}, ${year}`,
			others: lists.map(({ label, rows }) => ({
				key: label.replace(" ", "_"),
				label: `${label}, ${year}`,
				widget: rowsCard(`spotify · ${label} · ${year}`, rows),
			})),
		};
	},
	suggestions: [{ id: "music.wrapped", label: "what did you listen to this year?", input: wrappedInput() }],
	// "what did you listen to in 2025?": free, like the suggestion, for any
	// year the tool takes; one before the history answers so.
	templates: [
		{
			id: "music.year",
			parse: (q) => {
				if (/^what did you listen to this year$/i.test(q)) return wrappedInput();
				const m = /^what did you listen to in (\d{4})$/i.exec(q);
				return m ? wrappedInput(Number(m[1])) : null;
			},
		},
	],
	// After a year: its top fives when the card has only the first of each,
	// who was new, the longest streak, late nights, the top songs of the year
	// before.
	followups: (q, r, today) => {
		const year = yearAsked(spanIn(q), today);
		const y = year ?? yearOf(today);
		const these = y === yearOf(today) ? "this year" : `in ${y}`;
		return [
			...(r && wrappedTops(r.w)
				? [
						{ label: `top artists in ${y}?`, tool: "music_stats", input: { verb: "list", sort: "top_artists", year: y } as VerbCall },
						{ label: `top songs in ${y}?`, tool: "music_stats", input: { verb: "list", sort: "top_songs", year: y } as VerbCall },
					]
				: []),
			{ label: `who did you discover ${these}?`, tool: "music_moments", input: momentInput("discoveries", year) },
			{ label: `what was your longest streak ${these}?`, tool: "music_moments", input: momentInput("streaks", year) },
			{ label: "how much do you listen late at night?", tool: "music_moments", input: momentInput("late_night") },
			...(y - 1 >= FIRST_YEAR ? [{ label: `top songs in ${y - 1}?`, tool: "music_stats", input: { verb: "list", sort: "top_songs", year: y - 1 } }] : []),
		];
	},
});

// --- music_stats -------------------------------------------------------------

/** What a top or a count asks the history. */
type StatsInput = { metric: "top" | "count"; kind: "artist" | "track" | "album" | "total"; year: number | null; month: number | null; limit: number };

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

export function statsText({ q, r, start }: StatsAnswer): string {
	const scope = periodWords(periodKey(q));
	const partial = !r.complete && start ? `${onlySince(start)}, so this counts from then. ` : "";
	if (q.metric === "top") {
		const rows = r.rows ?? [];
		const things = KIND_PLURAL[q.kind];
		if (!rows.length)
			return !r.complete && start ? `${onlySince(start)}, so I can't say what my top ${things} were ${scope}.` : `I didn't play any ${things} ${scope}.`;
		return `${partial}My top ${things} ${scope}: ${rows.map((e, i) => `${i + 1}. ${byline(e)} (${plays(e.plays)})`).join(", ")}.`;
	}
	const n = r.plays ?? 0;
	if (n === 0 && !r.complete && start) return `${onlySince(start)}, so I can't count my listening ${scope}.`;
	return `${partial}${scope === "ever" ? "All told" : scope[0]!.toUpperCase() + scope.slice(1)} I listened for ${count(r.minutes ?? 0)} minutes over ${plays(n)}.`;
}

/** list(music)'s sorts, as the kind a top ranks. */
const TOP_KINDS = { top_artists: "artist", top_songs: "track", top_albums: "album" } as const;
/** The spans a top or count takes. */
const STATS_PERIODS = ["this_month", "last_month", "this_year", "last_year", "all_time"];
/** A top's rows with none asked, and its most. */
const TOP = 5;
const MAX_TOP = 20;

/** A list top or stats plays call, as the history asks it. */
const statsAsk = (q: VerbInput, today: string): StatsInput => ({
	...(q.verb === "list" ? { metric: "top", kind: TOP_KINDS[q.sort as keyof typeof TOP_KINDS] } : { metric: "count", kind: "total" }),
	...spanOf(spanIn(q), today),
	limit: Math.min((q.verb === "list" && q.limit) || TOP, MAX_TOP),
});

export const musicStatsCap = defineCapability({
	name: "music_stats",
	partOf: "now_playing",
	topic: "what he's listened to",
	description:
		"Tristan's most played artists, songs or albums, or his plays and minutes, over a year, a month of a year, or all time. complete is false when the history starts after the period does: say from when it counts.",
	input: VERB_INPUT,
	source: "music",
	tool: false,
	verbs: {
		list: {
			answers: "top_artists, top_songs or top_albums: his most played, ranked by plays (no period: all time; up to 20)",
			example: "top songs in 2025?",
			takes: { sort: Object.keys(TOP_KINDS), period: STATS_PERIODS },
			named: ["month", "year"],
			usual: { period: "all_time", limit: TOP },
			check: toCome,
		},
		stats: {
			answers: "plays total: how many plays and minutes he listened (no period: all time)",
			example: "how much music have you listened to this year?",
			takes: { metric: ["plays"], by: ["total"], period: STATS_PERIODS },
			named: ["month", "year"],
			usual: { period: "all_time" },
			check: toCome,
		},
	},
	trust: "third-party",
	sources: [musicStats],
	run: async (input, ctx): Promise<StatsAnswer | None> => {
		const q = statsAsk(input, ctx.today);
		const r = await ctx.load(musicStats, {
			metric: q.metric,
			kind: q.kind,
			period: periodKey(q),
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
			...(a.r.rows ? { rows: a.r.rows.map(plain) } : {}),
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
		];
	},
	toText: (a) => (a ? statsText(a) : "I can't reach my listening history right now."),
	toWidget: (a) => {
		if (!a) return null;
		const { q, r } = a;
		const key = periodKey(q);
		const when = key === "all" ? "all time" : key.length === 4 ? key : monthLabel(key);
		const caption = !r.complete && a.start ? `my listening history starts ${mediumDate(a.start)}` : undefined;
		if (q.metric === "top") {
			const rows = r.rows ?? [];
			if (!rows.length) return null;
			return rowsCard(`spotify · top ${KIND_PLURAL[q.kind]} · ${when}`, topRows(q.kind, rows), caption);
		}
		if (!r.plays && !r.complete) return null;
		return figureCard(`spotify · listening · ${when}`, {
			display: count(r.plays ?? 0),
			value: r.plays ?? 0,
			unit: "plays",
			stats: [{ label: "minutes", value: count(r.minutes ?? 0) }],
			...(caption ? { note: caption } : {}),
		});
	},
	offers: ({ q }) => ({ key: q.metric === "top" ? `top_${KIND_PLURAL[q.kind]}` : "plays" }),
	suggestions: [],
	examples: ["top songs in 2025?"],
	// "top songs in 2025?", "top artists in March 2026?": free.
	templates: [
		{
			id: "music.top",
			parse: (q) => {
				const m = /^(?:what were your )?top (artists|songs|albums) in (?:([a-z]+) )?(\d{4})$/i.exec(q);
				if (!m) return null;
				const sort = `top_${m[1]!.toLowerCase()}`;
				const month = m[2] ? MONTHS.indexOf(m[2].toLowerCase()) + 1 : null;
				if (month === 0) return null;
				return { verb: "list" as const, sort, ...(month ? { month: `${m[3]}-${String(month).padStart(2, "0")}` } : { year: Number(m[3]) }) };
			},
		},
	],
	followups: (input, _a, today) => {
		const q = statsAsk(input, today);
		const y = q.year ?? yearOf(today);
		return [
			...(q.metric === "top" && q.kind === "track" && !q.month ? [{ label: `top artists in ${y}?`, input: { verb: "list", sort: "top_artists", year: y } as VerbCall }] : []),
			{ label: `what did you listen to in ${y}?`, tool: "music_wrapped", input: wrappedInput(y) },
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

/** How many of each moment's list with none asked, and the most. */
const MOMENTS = 3;
const MAX_MOMENTS = 10;

/** A list moments (or one by name) call, as the history asks it: the year
 *  (null, this year), the kinds and how many of each. */
const momentsAsk = (q: VerbInput, today: string) => ({
	year: yearAsked(spanIn(q), today),
	kinds: q.verb === "list" && q.sort !== "moments" ? [q.sort as MomentKind] : [...MOMENT_KINDS],
	limit: Math.min((q.verb === "list" && q.limit) || MOMENTS, MAX_MOMENTS),
});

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
	const out: Widget[] = [];
	for (const k of r.kinds) {
		if (!m.complete && NEEDS_HISTORY.includes(k)) continue;
		if (k === "discoveries" && m.discoveries?.length)
			out.push(
				rowsCard(
					`spotify · discovered in ${m.year}`,
					m.discoveries.map((d) => ({ row: { title: d.name, value: plays(d.plays), detail: `first ${shortDate(d.first_day)}` }, images: d.artist_images, url: d.url })),
					caption,
				),
			);
		if (k === "streaks" && m.streaks?.length) {
			const [top, ...rest] = m.streaks;
			out.push(
				figureCard(`spotify · longest streak · ${m.year}`, {
					display: String(top!.days),
					value: top!.days,
					unit: top!.days === 1 ? "day" : "days",
					...(rest.length ? { stats: rest.slice(0, 4).map((s) => ({ label: s.name, value: `${s.days} days` })) } : {}),
					note: `${top!.name}, ${dayRange(top!.from, top!.to)}${caption ? `; ${caption}` : ""}`,
				}),
			);
		}
		if (k === "obsession" && m.obsession) {
			const o = m.obsession;
			const title = `spotify · obsession · ${m.year}`;
			// Its cover, large, with the figures beside it; with none, the song as the figure.
			const cover: Pictured = { row: { title: o.track, value: plays(o.plays), detail: `${pct(o.share)}% of the week of ${shortDate(o.week_of)} · ${o.artist}` }, images: o.album_images, url: o.url };
			out.push(
				rowsPart([cover]).form === "images"
					? rowsCard(title, [cover])
					: figureCard(title, {
							display: o.track,
							stats: [
								{ label: "plays", value: count(o.plays) },
								{ label: "of the week", value: `${pct(o.share)}%` },
							],
							note: `${o.artist} · week of ${shortDate(o.week_of)}`,
						}),
			);
		}
		if (k === "comebacks" && m.comebacks?.length)
			out.push(
				rowsCard(
					`spotify · comebacks in ${m.year}`,
					m.comebacks.map((c) => ({ row: { title: c.name, value: `${count(c.gap_days)} days away`, detail: `back ${shortDate(c.back_day)}, ${plays(c.plays_after)}` }, images: c.artist_images, url: c.url })),
					caption,
				),
			);
		if (k === "late_night" && m.late_night)
			out.push(
				figureCard(`spotify · late nights · ${m.year}`, {
					display: String(pct(m.late_night.share)),
					value: pct(m.late_night.share),
					unit: "%",
					...(m.late_night.peak_hour !== null ? { stats: [{ label: "peak hour", value: hourLabel(m.late_night.peak_hour) }] } : {}),
					note: `of my listening, midnight to 5am${caption ? `; ${caption}` : ""}`,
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
	description:
		"The moments of a year of Tristan's Spotify listening: discoveries (artists first heard that year, with 5+ plays), streaks (the most days in a row he played an artist), obsession (the week one song took the biggest share of his plays), comebacks (artists back after 180+ days away) and late_night (the share of minutes from midnight to 5am, and his peak hour). Ask for the kinds the question is about. complete is false when his history starts after Jan 1: then the figures count from historyStart, and discoveries and comebacks can't be told.",
	input: VERB_INPUT,
	source: "music",
	tool: false,
	verbs: {
		list: {
			answers: "moments: a year's discoveries (artists new to him), longest streaks, his obsession (the week one song took over), comebacks and late nights; or one of them by name (no period: this year)",
			example: "who did you discover this year?",
			takes: { sort: ["moments", ...MOMENT_KINDS], period: ["this_year", "last_year"] },
			named: ["year"],
			usual: { period: "this_year", limit: MOMENTS },
			check: toCome,
		},
	},
	trust: "third-party",
	sources: [musicMoments],
	run: async (q, ctx): Promise<MomentsResult> => {
		const { year, kinds, limit } = momentsAsk(q, ctx.today);
		const m = await ctx.load(musicMoments, { ...(year ? { year } : {}), kinds: kinds.join(","), limit });
		const start = m.complete ? null : (m.since ?? null);
		return { m, kinds, start, current: m.year === yearOf(ctx.today) };
	},
	toModel: (r) => {
		if (!r) return null;
		const { m } = r;
		return {
			...m,
			...(m.discoveries ? { discoveries: m.discoveries.map(plain) } : {}),
			...(m.obsession ? { obsession: plain(m.obsession) } : {}),
			...(m.comebacks ? { comebacks: m.comebacks.map(plain) } : {}),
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
	// A card a moment it has, as momentWidgets draws them.
	offers: ({ m, kinds }) => ({
		key: kinds.filter((k) => (m.complete || !NEEDS_HISTORY.includes(k)) && (k === "obsession" ? !!m.obsession : k === "late_night" ? !!m.late_night : !!m[k]?.length)),
	}),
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
					if (m) return momentInput(kind, m[2] ? Number(m[2]) : null);
				}
				return null;
			},
		},
	],
	// After one moment: the next ones not yet asked, then the year wrapped.
	followups: (q, _r, today) => {
		const { year, kinds } = momentsAsk(q, today);
		const these = year ? `in ${year}` : "this year";
		const rest = MOMENT_KINDS.filter((k) => !kinds.includes(k) && k !== "comebacks");
		return [
			// Late nights are asked without a year.
			...rest.map((k) => ({ label: MOMENT_QUESTIONS[k](these), input: momentInput(k, k === "late_night" ? null : year) })),
			year ? { label: `what did you listen to in ${year}?`, tool: "music_wrapped", input: wrappedInput(year) } : "music.wrapped",
		];
	},
});
