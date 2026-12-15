// The Spotify live feed, for the now_playing capability: what Tristan is
// playing, read from the same live feed the homepage's now-playing card opens
// (src/widgets/now-playing/config.ts). The feed is server-sent events; each
// message is a JSON snapshot of the player. The tool takes the first one and
// hangs up. The scrobbler plays no part: it keeps the history.

import { cleanLine } from "@whois/chat-protocol/sanitize";
import { albumArt } from "@whois/chat-protocol/cards/track";
import { defineLive } from "../core/source";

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

/** The feed as a source: read live, a result reused for 20 seconds. */
export const spotify = defineLive<NowPlaying | null>({
	name: "spotify",
	ttlSeconds: 20,
	read: ({ fetch }) => readNowPlaying(fetch),
});
