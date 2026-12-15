// The music tools: narrow, capped reads over the rollups, for the chat and
// the MCP server. Inputs are checked here, since a model writes them. Every
// rollup answer carries `through`, the Pacific day of the newest listen
// counted, and has the same keys on an empty DB, with `through` null. The
// clock is ctx.now; ctx.scrobbler is the raw table, when bound.

import { localDate } from "@whois/domain/time";
import type { DB } from "../db";
import { BadInput, type Ctx as SourceCtx, enumOf, wholeNumber } from "../source";
import { local, norm, SEP, type Kind } from "./aggregate";
import { dayPlays, type NowAnswer, type Scrobbler } from "./scrobbler";
import type { MusicNow } from "@whois/domain/music";

/** The tools' context and the scrobbler, when it's bound. */
export interface Ctx extends SourceCtx {
	scrobbler: Scrobbler | null;
}

const iso = (at: number) => new Date(at * 1000).toISOString();
const day = (at: number) => localDate(new Date(at * 1000));

/** The Pacific day of the newest listen counted, or null before the first. */
async function through(db: DB) {
	const r = await db.prepare("SELECT value FROM music_state WHERE key = 'cursor'").first<{ value: string }>();
	return r && r.value !== "0" ? day(Number(r.value)) : null;
}

export interface Entry {
	name: string;
	artist?: string;
	plays: number;
}

const entry = (r: { name: string; artist: string | null; plays: number }): Entry => ({
	name: r.name,
	...(r.artist ? { artist: r.artist } : {}),
	plays: r.plays,
});

/** What he's been playing lately: the last 7 or 30 days, `from` the day the
 *  window opens (null with `through`). */
export async function musicRecent(db: DB, input: { window?: unknown }, ctx: Ctx) {
	const window = enumOf(input.window, "window", ["7d", "30d"], "7d");
	const since = ctx.now - (window === "7d" ? 7 : 30) * 86400;
	const last = await through(db);
	const total = await db.prepare("SELECT COUNT(*) AS n FROM music_recent WHERE listened_at >= ?1").bind(since).first<{ n: number }>();
	const artists = await db
		.prepare("SELECT artist AS name, NULL AS artist, COUNT(*) AS plays FROM music_recent WHERE listened_at >= ?1 GROUP BY lower(artist) ORDER BY plays DESC LIMIT 5")
		.bind(since)
		.all<{ name: string; artist: null; plays: number }>();
	const tracks = await db
		.prepare(
			"SELECT track AS name, artist, COUNT(*) AS plays FROM music_recent WHERE listened_at >= ?1 GROUP BY lower(artist), lower(track) ORDER BY plays DESC LIMIT 5",
		)
		.bind(since)
		.all<{ name: string; artist: string; plays: number }>();
	return { window, from: last && day(since), through: last, plays: total?.n ?? 0, topArtists: artists.results.map(entry), topTracks: tracks.results.map(entry) };
}

/** Top artists, tracks or albums: all time, a year ("2024") or a month ("2024-03"). */
export async function musicTop(db: DB, input: { kind?: unknown; period?: unknown; limit?: unknown }) {
	const kind = enumOf<Kind>(input.kind, "kind", ["artist", "track", "album"], "artist");
	const period = input.period === undefined || input.period === "" ? "all" : input.period;
	if (typeof period !== "string" || !/^(all|\d{4}|\d{4}-(0[1-9]|1[0-2]))$/.test(period)) throw new BadInput('period is "all", a year like "2024" or a month like "2024-03"');
	const limit = wholeNumber(input.limit, "limit", { max: 10, dflt: 5 });
	const { results } = await db
		.prepare("SELECT name, artist, plays FROM music_counts WHERE period = ?1 AND kind = ?2 ORDER BY plays DESC, last_at DESC LIMIT ?3")
		.bind(period, kind, limit)
		.all<{ name: string; artist: string | null; plays: number }>();
	return { kind, period, through: await through(db), entries: results.map(entry) };
}

/** One artist's history with him: plays, first and last heard, peak month,
 *  and plays in the years where they made his top 50. A miss is found: false
 *  with the counted artists whose names contain it, most played first. */
export async function musicArtist(db: DB, input: { name?: unknown }) {
	const name = typeof input.name === "string" ? input.name.trim() : "";
	if (!name || name.length > 200) throw new BadInput("name is the artist's name");
	const key = norm(name);
	const all = await db
		.prepare(
			`SELECT name, plays, first_at, last_at,
			   (SELECT COUNT(*) + 1 FROM music_counts o WHERE o.period = 'all' AND o.kind = 'artist' AND o.plays > c.plays) AS rank
			 FROM music_counts c WHERE period = 'all' AND kind = 'artist' AND key = ?1`,
		)
		.bind(key)
		.first<{ name: string; plays: number; first_at: number; last_at: number; rank: number }>();
	if (!all) {
		const { results: near } = await db
			.prepare("SELECT name FROM music_counts WHERE period = 'all' AND kind = 'artist' AND instr(key, ?1) > 0 ORDER BY plays DESC LIMIT 10")
			.bind(key)
			.all<{ name: string }>();
		return { name, found: false as const, through: await through(db), candidates: near.map((r) => r.name) };
	}
	const { results } = await db
		.prepare("SELECT period, plays FROM music_counts WHERE kind = 'artist' AND key = ?1 AND period != 'all' ORDER BY period")
		.bind(key)
		.all<{ period: string; plays: number }>();
	const months = results.filter((r) => r.period.length === 7);
	const peak = months.reduce<{ period: string; plays: number } | null>((best, r) => (!best || r.plays > best.plays ? r : best), null);
	const tracks = await db
		.prepare("SELECT name, NULL AS artist, plays FROM music_counts WHERE period = 'all' AND kind = 'track' AND key LIKE ?1 ESCAPE '\\' ORDER BY plays DESC LIMIT 3")
		.bind(`${key.replace(/[\\%_]/g, (c) => `\\${c}`)}${SEP}%`)
		.all<{ name: string; artist: null; plays: number }>();
	return {
		name: all.name,
		found: true as const,
		through: await through(db),
		plays: all.plays,
		rank: all.rank,
		firstHeard: iso(all.first_at),
		lastHeard: iso(all.last_at),
		peakMonth: peak ? { month: peak.period, plays: peak.plays } : null,
		byYear: results.filter((r) => r.period.length === 4).map((r) => ({ year: r.period, plays: r.plays })),
		topTracks: tracks.results.map(entry),
	};
}

/** Plays, distinct artists and new artists per month, newest last. */
export async function musicTrends(db: DB, input: { months?: unknown }) {
	const n = wholeNumber(input.months, "months", { max: 24, dflt: 12 });
	const { results } = await db
		.prepare("SELECT month, plays, artists FROM (SELECT * FROM music_months ORDER BY month DESC LIMIT ?1) ORDER BY month")
		.bind(n)
		.all<{ month: string; plays: number; artists: number }>();
	if (!results.length) return { through: null, months: [] };
	const firsts = await db
		.prepare("SELECT first_at FROM music_counts WHERE period = 'all' AND kind = 'artist' AND first_at >= ?1")
		.bind(Math.floor(Date.parse(`${results[0]!.month}-01T00:00:00Z`) / 1000) - 86400)
		.all<{ first_at: number }>();
	const fresh = new Map<string, number>();
	for (const { first_at } of firsts.results) {
		const m = local(first_at).month;
		fresh.set(m, (fresh.get(m) ?? 0) + 1);
	}
	return { through: await through(db), months: results.map((r) => ({ ...r, newArtists: fresh.get(r.month) ?? 0 })) };
}

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** When he listens, all time, Pacific time. With no plays, the busiest hour
 *  and day are null and the shares 0. */
export async function musicHabits(db: DB) {
	const { results } = await db.prepare("SELECT dow, hour, plays FROM music_hours").all<{ dow: number; hour: number; plays: number }>();
	const total = results.reduce((s, r) => s + r.plays, 0);
	const byHour = Array.from({ length: 24 }, (_, h) => results.filter((r) => r.hour === h).reduce((s, r) => s + r.plays, 0));
	const byDay = DAY_NAMES.map((_, d) => results.filter((r) => r.dow === d).reduce((s, r) => s + r.plays, 0));
	const share = (hours: number[]) => (total ? Math.round((hours.reduce((s, h) => s + byHour[h]!, 0) / total) * 100) : 0);
	const top = (xs: number[]) => xs.indexOf(Math.max(...xs));
	return {
		through: await through(db),
		plays: total,
		busiestHour: total ? top(byHour) : null,
		busiestDay: total ? DAY_NAMES[top(byDay)]! : null,
		percent: { morning: share([6, 7, 8, 9, 10, 11]), afternoon: share([12, 13, 14, 15, 16, 17]), evening: share([18, 19, 20, 21]), lateNight: share([22, 23, 0, 1, 2, 3, 4, 5]) },
		byDay: Object.fromEntries(DAY_NAMES.map((d, i) => [d, byDay[i]])),
	};
}

/** Every play on one past Pacific day, from the scrobbler's raw table. Today
 *  is refused and each time is rounded down to the hour, so the public tool
 *  never says where he is or what he's doing right now. */
export async function musicDay(_db: DB, input: { date?: unknown }, ctx: Ctx) {
	const date = typeof input.date === "string" ? input.date : "";
	if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) throw new BadInput('date is "YYYY-MM-DD"');
	if (date >= day(ctx.now)) throw new BadInput("date is a past day, before today (Pacific)");
	if (!ctx.scrobbler) throw new BadInput("day needs the scrobbler");
	const plays = await dayPlays(ctx.scrobbler, date);
	return { date, plays: plays.length, tracks: plays.map((p) => ({ at: iso(p.at - (p.at % 3600)), artist: p.artist, track: p.track })) };
}

/** How fresh the rollups are and, with the scrobbler bound, its health
 *  (only that: the rest of its status isn't public). */
export async function musicStatus(db: DB, ctx: Ctx) {
	const state = await db.prepare("SELECT key, value FROM music_state").all<{ key: string; value: string }>();
	const run = await db
		.prepare("SELECT started_at, finished_at, ok, rows, error FROM runs WHERE source = 'music' ORDER BY id DESC LIMIT 1")
		.first<{ started_at: number; finished_at: number | null; ok: number | null; rows: number | null; error: string | null }>();
	const v = Object.fromEntries(state.results.map((r) => [r.key, r.value]));
	const counts = {
		counted: Number(v.counted ?? 0),
		latestListen: v.cursor && v.cursor !== "0" ? iso(Number(v.cursor)) : null,
		rebuilding: v.rebuilding === "1",
		lastRun: run ? { at: iso(run.started_at), ok: run.ok === 1, listens: run.rows, error: run.error } : null,
	};
	if (!ctx.scrobbler) return counts;
	const h = await ctx.scrobbler.status();
	return { ...counts, source: "scrobbler", scrobbler: { needsReconnect: h.needs_reconnect, reconnectBy: h.reconnect_by, gaps30d: h.gaps_30d } };
}

/** A Spotify track id: base62. Anything else gets no link. */
const TRACK_ID = /^[0-9A-Za-z]{10,30}$/;

/** What's playing now, asked live through the scrobbler, in MusicNow's shape
 *  (@whois/domain/music). Public: it's what the home page's player shows. */
export async function musicNow(ctx: Ctx): Promise<MusicNow> {
	if (!ctx.scrobbler) throw new Error("SCROBBLER is not bound.");
	return toNow(await ctx.scrobbler.now(), ctx.now * 1000);
}

export function toNow(a: NowAnswer, at: number): MusicNow {
	const p = a.play;
	const track = p?.track?.trim() || null;
	const artists = (p?.artists ?? []).map((x) => x.name?.trim() ?? "").filter(Boolean).join(", ");
	const album = p?.album?.trim();
	const id = p?.track_id ?? "";
	const duration = p?.duration_ms;
	const progress = a.progress_ms;
	const durationMs = typeof duration === "number" && Number.isInteger(duration) && duration > 0 ? duration : undefined;
	const progressMs =
		track && typeof progress === "number" && Number.isFinite(progress) && progress >= 0
			? Math.round(durationMs ? Math.min(progress, durationMs) : progress)
			: undefined;
	return {
		playing: Boolean(a.is_playing && track),
		track,
		artists: track ? artists : "",
		...(track && album ? { album } : {}),
		...(track && TRACK_ID.test(id) ? { url: `https://open.spotify.com/track/${id}` } : {}),
		...(progressMs !== undefined ? { progressMs } : {}),
		...(track && durationMs ? { durationMs } : {}),
		at,
	};
}
