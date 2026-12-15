// What Tristan is playing, for the now_playing capability. First the Data
// Worker's music `now` (the scrobbler asking Spotify, reused for 20 s
// there): one quick RPC. When DATA isn't bound or that fails, the live feed
// the homepage's now-playing card opens (src/widgets/now-playing/config.ts):
// server-sent events, each message a JSON snapshot of the player; the tool
// takes the first one and hangs up. The feed is the slow way: a cold
// instance sends nothing until its first poll of Spotify, 5 s in.

import { MusicNow } from "@whois/domain/music";
import { cleanLine } from "@whois/chat-protocol/sanitize";
import { albumArt } from "@whois/chat-protocol/cards/track";
import { defineLive, type DataService } from "../core/source";

export const SPOTIFY_SSE_URL = "https://spotify-stream-player-j2yxapx3oa-uk.a.run.app/";
/** The feed answers only this site's origin, and a server-side fetch sends
 *  none, so the Worker names it (a browser sets its own and ignores this). */
const FEED_ORIGIN = "https://tristantimblin.dev";

export interface NowPlaying {
	/** Whether a track is playing right now. */
	playing: boolean;
	track: string;
	artists: string;
	album?: string;
	url?: string;
	/** The album's cover on Spotify's image CDN (albumArt). */
	art?: string;
	/** How far into the track, as of `at`, and its length. */
	progressMs?: number;
	durationMs?: number;
	/** Unix ms: when progressMs was true. */
	at?: number;
}

const line = (s: string) => cleanLine(s, { collapse: true });
const wholeMs = (n: unknown) => (typeof n === "number" && Number.isFinite(n) && n >= 0 ? Math.round(n) : undefined);

/** Progress, length and when, kept only when they make sense together. */
function timing(progress: unknown, duration: unknown, at: number | undefined): Pick<NowPlaying, "progressMs" | "durationMs" | "at"> {
	const durationMs = wholeMs(duration) || undefined;
	let progressMs = wholeMs(progress);
	if (progressMs !== undefined && durationMs) progressMs = Math.min(progressMs, durationMs);
	return {
		...(progressMs !== undefined && at ? { progressMs, at } : {}),
		...(durationMs ? { durationMs } : {}),
	};
}

/** One feed message into NowPlaying; null when it carries no track (or
 *  none left once cleaned: names come from Spotify, so they're one-line text
 *  without escapes or bidi tricks, @whois/chat-protocol/sanitize). The field names are
 *  the ones @tristimb/spotify-stream-player reads. */
export function parseNowPlaying(data: string): NowPlaying | null {
	let m: Record<string, unknown>;
	try {
		m = JSON.parse(data);
	} catch {
		return null;
	}
	const track = typeof m.track === "string" ? line(m.track) : "";
	if (!track) return null;
	const a = m.artists;
	const artists = Array.isArray(a)
		? a.map((x) => line(typeof x === "string" ? x : typeof x === "object" && x && "name" in x ? String(x.name) : "")).filter(Boolean).join(", ")
		: typeof a === "string"
			? line(a)
			: "";
	return {
		playing: m.playing === true && m.destroy !== true,
		track,
		artists,
		...(typeof m.album === "string" && line(m.album) ? { album: line(m.album) } : {}),
		...(typeof m.url === "string" && /^https:\/\//.test(m.url) ? { url: m.url } : {}),
		...((art) => (art ? { art } : {}))(albumArt(m.cover, m.covers)),
		// `time` is when the server measured `progress` (Spotify's timestamp),
		// which a replayed message keeps: the player anchors on it too.
		...timing(m.progress, m.duration, typeof m.time === "string" ? Date.parse(m.time) || undefined : undefined),
	};
}

/** The Data Worker's music `now` into NowPlaying, cleaned like the feed's
 *  names; null when nothing has ever played. Throws when it doesn't fit. */
export function fromMusicNow(raw: unknown): NowPlaying | null {
	const n = MusicNow.parse(raw);
	const track = n.track ? line(n.track) : "";
	if (!track) return null;
	const album = n.album ? line(n.album) : "";
	return {
		playing: n.playing,
		track,
		artists: line(n.artists),
		...(album ? { album } : {}),
		...(n.url ? { url: n.url } : {}),
		...timing(n.progressMs, n.durationMs, n.at),
	};
}

/** How long Spotify's oEmbed gets to name a cover. */
const ART_MS = 1500;
/** Covers looked up, by track page; null when Spotify gave none. */
const covers = new Map<string, string | null>();

/** A track's cover from Spotify's public oEmbed (the scrobbler stores no
 *  images): its thumbnail_url, kept only if it's on Spotify's image CDN.
 *  Remembered per track for the isolate's life (the last 64). Undefined
 *  when there's none or Spotify doesn't answer in time; never throws. */
export async function coverFor(url: string, fetchImpl: typeof fetch = fetch, timeoutMs = ART_MS): Promise<string | undefined> {
	if (!/^https:\/\/open\.spotify\.com\/track\/[0-9A-Za-z]{10,30}$/.test(url)) return undefined;
	if (covers.has(url)) return covers.get(url) ?? undefined;
	const ctrl = new AbortController();
	const timer = setTimeout(() => ctrl.abort(), timeoutMs);
	try {
		const res = await fetchImpl(`https://open.spotify.com/oembed?url=${encodeURIComponent(url)}`, { signal: ctrl.signal });
		if (!res.ok) return undefined;
		const art = albumArt(((await res.json()) as { thumbnail_url?: unknown } | null)?.thumbnail_url) ?? null;
		if (covers.size >= 64) covers.delete(covers.keys().next().value!);
		covers.set(url, art);
		return art ?? undefined;
	} catch {
		return undefined;
	} finally {
		clearTimeout(timer);
	}
}

/** How long the Data Worker gets before the feed is tried. */
const DATA_MS = 4000;

/** music `now` over RPC, or throws (no answer within DATA_MS too). */
export async function readMusicNow(data: DataService, timeoutMs = DATA_MS): Promise<NowPlaying | null> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const late = new Promise<never>((_, reject) => {
		timer = setTimeout(() => reject(new Error("music now: no answer")), timeoutMs);
	});
	try {
		return fromMusicNow(await Promise.race([data.call("music", "now", {}), late]));
	} finally {
		clearTimeout(timer);
	}
}

/** The `data:` payload of the first complete event in an SSE text, if any. */
export function firstEventData(text: string): string | null {
	const end = text.search(/\r?\n\r?\n/);
	if (end < 0) return null;
	const data = text
		.slice(0, end)
		.split(/\r?\n/)
		.filter((l) => l.startsWith("data:"))
		.map((l) => l.slice(5).replace(/^ /, ""))
		.join("\n");
	return data.trim() ? data : null;
}

/** Opens the feed with fetch, reads until the first message with a track,
 *  and hangs up. Null when the feed answered but ended with no track;
 *  throws when it doesn't answer (an error status, or nothing within
 *  `timeoutMs`), so a capability can tell the two apart. */
export async function readNowPlaying(
	fetchImpl: typeof fetch = fetch,
	url = SPOTIFY_SSE_URL,
	timeoutMs = 5000,
): Promise<NowPlaying | null> {
	const ctrl = new AbortController();
	const timer = setTimeout(() => ctrl.abort(), timeoutMs);
	try {
		const res = await fetchImpl(url, { headers: { accept: "text/event-stream", origin: FEED_ORIGIN }, signal: ctrl.signal });
		if (!res.ok || !res.body) throw new Error(`spotify feed HTTP ${res.status}`);
		const reader = res.body.getReader();
		const dec = new TextDecoder();
		let buf = "";
		for (;;) {
			const { done, value } = await reader.read();
			if (value) buf += dec.decode(value, { stream: true });
			let data: string | null;
			while ((data = firstEventData(buf)) !== null || /\r?\n\r?\n/.test(buf)) {
				const cut = buf.search(/\r?\n\r?\n/);
				buf = buf.slice(cut).replace(/^\r?\n\r?\n/, "");
				const np = data ? parseNowPlaying(data) : null;
				if (np) return np;
			}
			if (done) return null;
		}
	} finally {
		clearTimeout(timer);
		ctrl.abort();
	}
}

/** The Data Worker when it answers (its cover from Spotify's oEmbed), else
 *  the feed (its cover in the message). A result is reused for 10 seconds
 *  (the scrobbler keeps its own for 20). */
export const spotify = defineLive<NowPlaying | null>({
	name: "spotify",
	ttlSeconds: 10,
	read: async ({ fetch, data }) => {
		if (data) {
			try {
				const np = await readMusicNow(data);
				const art = np?.url ? await coverFor(np.url, fetch) : undefined;
				return np && art ? { ...np, art } : np;
			} catch (e) {
				console.warn("spotify: music now failed, reading the feed:", e instanceof Error ? e.message : "error");
			}
		}
		return readNowPlaying(fetch);
	},
});
