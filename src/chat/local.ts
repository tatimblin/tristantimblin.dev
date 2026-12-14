// The page's own loader, for when no /ask Worker is set (PUBLIC_ASK_URL):
// the core then runs right in the browser, on the datasets bundled into the
// page (src/data, the same files the site publishes at /chat-data/; read by
// src/lib/chat-data.ts, so a new dataset needs no line here) and the same
// Spotify feed the homepage card opens.

import { bundled } from "../lib/chat-data";
import { memoryLoader, type Load } from "../../worker/src/core/source";
import { parseNowPlaying, spotify, SPOTIFY_SSE_URL, type NowPlaying } from "../../worker/src/sources/music";

/** The first message with a track from the feed, via EventSource (which the
 *  feed already allows from this site); null after `timeoutMs`. */
export function nowPlayingFromFeed(timeoutMs = 5000): Promise<NowPlaying | null> {
	return new Promise((resolve) => {
		let es: EventSource;
		try {
			es = new EventSource(SPOTIFY_SSE_URL);
		} catch {
			return resolve(null);
		}
		const finish = (np: NowPlaying | null) => {
			clearTimeout(timer);
			es.close();
			resolve(np);
		};
		const timer = setTimeout(() => finish(null), timeoutMs);
		es.onmessage = (e) => {
			const np = parseNowPlaying(String(e.data));
			if (np) finish(np);
		};
	});
}

export const localLoad: Load = memoryLoader(bundled, { live: { [spotify.name]: () => nowPlayingFromFeed() } });
