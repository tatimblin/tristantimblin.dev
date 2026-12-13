// Listens into the rollups the D1 tables hold (migrations/0001_music.sql).
// Pure: the collector turns the result into upserts.
//
// Artists, tracks and albums are keyed by their lower-cased names, not
// MusicBrainz ids: ListenBrainz matches a listen to MusicBrainz some of the
// time, and keying by id would split one artist in two.

import type { Listen } from "./listenbrainz";

/** Pacific time: what "this month" and "at night" mean on the site. */
export const TIME_ZONE = "America/Los_Angeles";
export const RECENT_DAYS = 30;
/** How many entries a closed month, a closed year and all-time keep, by kind. */
export const KEEP = { month: 25, year: 50, allTracks: 500 } as const;

export type Kind = "artist" | "track" | "album";

export interface Count {
	period: string;
	kind: Kind;
	key: string;
	name: string;
	artist: string | null;
	plays: number;
	first: number;
	last: number;
}

export interface Rollup {
	recent: Listen[];
	counts: Count[];
	months: Map<string, number>;
	/** "dow:hour" → plays. */
	hours: Map<string, number>;
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const fmt = new Intl.DateTimeFormat("en-US", {
	timeZone: TIME_ZONE,
	year: "numeric",
	month: "2-digit",
	weekday: "short",
	hour: "2-digit",
	hourCycle: "h23",
});

/** A moment's year, "YYYY-MM", weekday (0 = Sunday) and hour, in Pacific time. */
export function local(at: number): { year: string; month: string; dow: number; hour: number } {
	const p = Object.fromEntries(fmt.formatToParts(new Date(at * 1000)).map((x) => [x.type, x.value]));
	return { year: p.year!, month: `${p.year}-${p.month}`, dow: DAYS.indexOf(p.weekday!), hour: Number(p.hour) };
}

/** Separates the artist from the title in a track or album key. */
export const SEP = "\u001f";

export const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

export function rollup(listens: Listen[], now: number): Rollup {
	const counts = new Map<string, Count>();
	const months = new Map<string, number>();
	const hours = new Map<string, number>();
	const add = (period: string, kind: Kind, key: string, name: string, artist: string | null, at: number) => {
		const id = `${period}\u001f${kind}\u001f${key}`;
		const c = counts.get(id);
		if (!c) counts.set(id, { period, kind, key, name, artist, plays: 1, first: at, last: at });
		else {
			c.plays++;
			if (at < c.first) c.first = at;
			if (at >= c.last) {
				c.last = at;
				c.name = name;
				c.artist = artist;
			}
		}
	};
	for (const l of listens) {
		const t = local(l.at);
		const artistKey = norm(l.artist);
		for (const period of ["all", t.year, t.month]) {
			add(period, "artist", artistKey, l.artist, null, l.at);
			add(period, "track", `${artistKey}${SEP}${norm(l.track)}`, l.track, l.artist, l.at);
			if (l.album) add(period, "album", `${artistKey}${SEP}${norm(l.album)}`, l.album, l.artist, l.at);
		}
		months.set(t.month, (months.get(t.month) ?? 0) + 1);
		const h = `${t.dow}:${t.hour}`;
		hours.set(h, (hours.get(h) ?? 0) + 1);
	}
	const since = now - RECENT_DAYS * 86400;
	return { recent: listens.filter((l) => l.at >= since), counts: [...counts.values()], months, hours };
}
