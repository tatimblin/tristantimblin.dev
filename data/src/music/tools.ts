// The music tools: narrow, capped reads over the rollups, for the chat and
// the MCP server. Inputs are checked here, since a model writes them.

import type { DB } from "../db";
import { BadInput } from "../source";
import { local, norm, SEP, type Kind } from "./aggregate";

export { BadInput };

const clamp = (n: unknown, max: number, dflt: number) => {
	const v = n === undefined ? dflt : Number(n);
	if (!Number.isInteger(v) || v < 1) throw new BadInput("limit must be a positive whole number");
	return Math.min(v, max);
};

const iso = (at: number) => new Date(at * 1000).toISOString();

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

/** What he's been playing lately: the last 7 or 30 days. */
export async function recentListening(db: DB, input: { window?: string }, now = Math.floor(Date.now() / 1000)) {
	const window = input.window ?? "7d";
	if (window !== "7d" && window !== "30d") throw new BadInput('window is "7d" or "30d"');
	const since = now - (window === "7d" ? 7 : 30) * 86400;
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
	return { window, plays: total?.n ?? 0, topArtists: artists.results.map(entry), topTracks: tracks.results.map(entry) };
}

/** Top artists, tracks or albums: all time, a year ("2024") or a month ("2024-03"). */
export async function topMusic(db: DB, input: { kind?: string; period?: string; limit?: number }) {
	const kind = (input.kind ?? "artist") as Kind;
	if (!["artist", "track", "album"].includes(kind)) throw new BadInput('kind is "artist", "track" or "album"');
	const period = input.period ?? "all";
	if (!/^(all|\d{4}|\d{4}-(0[1-9]|1[0-2]))$/.test(period)) throw new BadInput('period is "all", a year like "2024" or a month like "2024-03"');
	const limit = clamp(input.limit, 10, 5);
	const { results } = await db
		.prepare("SELECT name, artist, plays FROM music_counts WHERE period = ?1 AND kind = ?2 ORDER BY plays DESC, last_at DESC LIMIT ?3")
		.bind(period, kind, limit)
		.all<{ name: string; artist: string | null; plays: number }>();
	return { kind, period, entries: results.map(entry) };
}

/** One artist's history with him: plays, first and last heard, peak month,
 *  and plays in the years where they made his top 50. */
export async function artistStory(db: DB, input: { name?: string }) {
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
	if (!all) return { name, found: false as const };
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
export async function listeningTrends(db: DB, input: { months?: number }) {
	const n = clamp(input.months, 24, 12);
	const { results } = await db
		.prepare("SELECT month, plays, artists FROM (SELECT * FROM music_months ORDER BY month DESC LIMIT ?1) ORDER BY month")
		.bind(n)
		.all<{ month: string; plays: number; artists: number }>();
	if (!results.length) return { months: [] };
	const firsts = await db
		.prepare("SELECT first_at FROM music_counts WHERE period = 'all' AND kind = 'artist' AND first_at >= ?1")
		.bind(Math.floor(Date.parse(`${results[0]!.month}-01T00:00:00Z`) / 1000) - 86400)
		.all<{ first_at: number }>();
	const fresh = new Map<string, number>();
	for (const { first_at } of firsts.results) {
		const m = local(first_at).month;
		fresh.set(m, (fresh.get(m) ?? 0) + 1);
	}
	return { months: results.map((r) => ({ ...r, newArtists: fresh.get(r.month) ?? 0 })) };
}

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** When he listens, all time, Pacific time. */
export async function listeningHabits(db: DB) {
	const { results } = await db.prepare("SELECT dow, hour, plays FROM music_hours").all<{ dow: number; hour: number; plays: number }>();
	const total = results.reduce((s, r) => s + r.plays, 0);
	if (!total) return { plays: 0 };
	const byHour = Array.from({ length: 24 }, (_, h) => results.filter((r) => r.hour === h).reduce((s, r) => s + r.plays, 0));
	const byDay = DAY_NAMES.map((_, d) => results.filter((r) => r.dow === d).reduce((s, r) => s + r.plays, 0));
	const share = (hours: number[]) => Math.round((hours.reduce((s, h) => s + byHour[h]!, 0) / total) * 100);
	const top = (xs: number[]) => xs.indexOf(Math.max(...xs));
	return {
		plays: total,
		busiestHour: top(byHour),
		busiestDay: DAY_NAMES[top(byDay)],
		percent: { morning: share([6, 7, 8, 9, 10, 11]), afternoon: share([12, 13, 14, 15, 16, 17]), evening: share([18, 19, 20, 21]), lateNight: share([22, 23, 0, 1, 2, 3, 4, 5]) },
		byDay: Object.fromEntries(DAY_NAMES.map((d, i) => [d, byDay[i]])),
	};
}

/** How fresh the rollups are. */
export async function musicStatus(db: DB) {
	const state = await db.prepare("SELECT key, value FROM music_state").all<{ key: string; value: string }>();
	const run = await db
		.prepare("SELECT started_at, finished_at, ok, rows, error FROM runs WHERE source = 'music' ORDER BY id DESC LIMIT 1")
		.first<{ started_at: number; finished_at: number | null; ok: number | null; rows: number | null; error: string | null }>();
	const v = Object.fromEntries(state.results.map((r) => [r.key, r.value]));
	return {
		counted: Number(v.counted ?? 0),
		latestListen: v.cursor && v.cursor !== "0" ? iso(Number(v.cursor)) : null,
		rebuilding: v.rebuilding === "1",
		lastRun: run ? { at: iso(run.started_at), ok: run.ok === 1, listens: run.rows, error: run.error } : null,
	};
}
