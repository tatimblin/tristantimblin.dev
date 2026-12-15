// The Spotify live feed, for the now_playing capability: what Tristan is
// playing, read from the same live feed the homepage's now-playing card opens
// (src/widgets/now-playing/config.ts). The feed is server-sent events; each
// message is a JSON snapshot of the player. The tool takes the first one and
// hangs up. The scrobbler plays no part: it keeps the history.

import { parse } from "@tristimb/spotify-stream-player/stream";
import { trackFromStream, type TrackData } from "@whois/chat-protocol/cards/track";
import { defineLive } from "../core/source";

export const SPOTIFY_SSE_URL = "https://spotify-stream-player-j2yxapx3oa-uk.a.run.app/";
/** The feed answers only this site's origin, and a server-side fetch sends
 *  none, so the Worker names it (a browser sets its own and ignores this). */
const FEED_ORIGIN = "https://tristantimblin.dev";

/** A reading, as the track@1 card's data (its name and title are the tool's
 *  to set): the page's live card reads the stream the same way. */
export type NowPlaying = Omit<TrackData, "name" | "title">;

/** One feed message into NowPlaying, parsed as the player package parses it;
 *  null when it carries no track (or none left once cleaned). */
export function parseNowPlaying(data: string): NowPlaying | null {
	const s = parse(data);
	return s && trackFromStream(s);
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
