// The Spotify scrobbler (the spotify-scrobbler Worker, its own D1): every
// play, read over a service binding (SCROBBLER in wrangler.jsonc). It is the
// raw table; this Worker keeps only the rollups built from it.
//
// `plays(afterSec, limit)` answers up to `limit` plays after `afterSec`
// (exclusive), oldest first. `played_at` is unix MILLISECONDS and marks when
// the track ended. Pages can overlap by a second, so plays in the cursor's
// own second are dropped: they were counted last time.

import { addDays } from "@whois/domain/time";
import { TIME_ZONE } from "./aggregate";

/** The most plays one page asks for. */
export const PAGE = 1000;

export interface Listen {
	/** Unix seconds. */
	at: number;
	artist: string;
	track: string;
	album?: string;
}

export interface Page {
	listens: Listen[];
	/** The newest play in the page, unreadable ones included, so a cursor
	 *  always moves past them; null for an empty page. */
	newest: number | null;
	/** Plays in the page, unreadable ones included. */
	seen: number;
	/** Whether more may follow. */
	full: boolean;
}

/** What the hourly run (collect.ts) pages through. */
export interface Client {
	/** All plays the source holds. */
	count(): Promise<number>;
	/** Up to PAGE listens after `minTs`, oldest first. */
	after(minTs: number): Promise<Page>;
}

export interface Play {
	played_at: number;
	track?: string;
	artists?: { name?: string }[];
	album?: string;
}

/** The scrobbler's answer to `now()`: Spotify asked live (reused for up to
 *  20 seconds), or, when nothing plays or Spotify won't answer, the latest
 *  stored play with is_playing false. `play` is null before the first play. */
export interface NowAnswer {
	is_playing: boolean;
	progress_ms: number | null;
	play: {
		track_id?: string | null;
		track?: string;
		artists?: { name?: string }[];
		album?: string | null;
		duration_ms?: number | null;
	} | null;
}

/** The scrobbler's RPC, as bound. */
export interface Scrobbler {
	plays(afterSec: number, limit: number): Promise<{ plays: Play[]; next: number | null }>;
	count(): Promise<{ count: number }>;
	status(): Promise<Record<string, unknown>>;
	now(): Promise<NowAnswer>;
}

export function toListen(p: Play): Listen | null {
	const artist = p.artists?.[0]?.name?.trim() ?? "";
	const track = p.track?.trim() ?? "";
	if (typeof p.played_at !== "number" || !artist || !track) return null;
	const album = p.album?.trim();
	return { at: Math.floor(p.played_at / 1000), artist, track, ...(album ? { album } : {}) };
}

export function scrobblerClient(s: Scrobbler): Client {
	return {
		count: async () => (await s.count()).count,
		async after(minTs): Promise<Page> {
			const { plays, next } = await s.plays(minTs, PAGE);
			const fresh = plays.filter((p) => Math.floor(p.played_at / 1000) > minTs);
			const listens = fresh.map(toListen).filter((l): l is Listen => l !== null);
			const newest = fresh.length ? Math.floor(Math.max(...fresh.map((p) => p.played_at)) / 1000) : null;
			return { listens, newest, seen: fresh.length, full: next !== null };
		},
	};
}

/** Unix seconds of midnight, Pacific time, starting a "YYYY-MM-DD". */
function pacificMidnight(date: string): number {
	const guess = Date.parse(`${date}T08:00:00Z`) / 1000;
	// 08:00 UTC is midnight in PST; in PDT it's 01:00, so step back an hour.
	const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: TIME_ZONE, hour: "2-digit", hourCycle: "h23" }).format(guess * 1000));
	return guess - hour * 3600;
}

/** Every play on one day (Pacific time), oldest first, capped. */
export async function dayPlays(s: Scrobbler, date: string, cap = 400): Promise<Listen[]> {
	const start = pacificMidnight(date);
	// The next midnight, not start + 24h: DST days run 23 or 25 hours.
	const end = pacificMidnight(addDays(date, 1));
	const out: Listen[] = [];
	let after = start - 1;
	while (out.length < cap) {
		const { plays, next } = await s.plays(after, PAGE);
		for (const p of plays) {
			const l = toListen(p);
			if (!l || l.at <= after) continue;
			if (l.at >= end) return out;
			out.push(l);
		}
		if (next === null || !plays.length) break;
		// A page can end on the second it started from; always move forward.
		after = Math.max(next, after + 1);
	}
	return out.slice(0, cap);
}
