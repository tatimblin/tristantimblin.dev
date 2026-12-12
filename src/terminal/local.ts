// The page's own sources, for when no /ask Worker is set (PUBLIC_ASK_URL):
// the core then runs right in the browser, on the bike log bundled into the
// page and the same Spotify feed the homepage card opens.

import csv from "../data/bike-stats.csv?raw";
import type { Sources } from "../../worker/src/core/ask";
import { parseRides } from "../../worker/src/tools/biking";
import { parseNowPlaying, SPOTIFY_SSE_URL, type NowPlaying } from "../../worker/src/tools/music";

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

export const localSources: Sources = {
	rides: () => parseRides(csv),
	nowPlaying: () => nowPlayingFromFeed(),
};
