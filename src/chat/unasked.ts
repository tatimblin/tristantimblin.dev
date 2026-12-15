// The now playing card, posted without being asked: soon after the page
// loads it opens the spotify-stream-player stream (live-track.ts says more),
// and when a track is playing, posts its card as a turn of its own (no
// question echoed) once the visitor has been quiet for QUIET_MS: nothing
// typed, no answer running, the prompt line empty. Typing or asking puts it
// off; it never lands in the middle of a question. Music that starts later
// comes through the same way, for up to WATCH_FOR. A hidden tab closes the
// stream until it's back.
//
// Once per page: after it posts, it's done. It also stops, posting nothing,
// once any track card is on the page (the visitor asked "what are you
// listening to?" first), when the stream doesn't answer within TIMEOUT_MS,
// and when the page goes.

import type { NowPlaying, StreamOptions } from "@tristimb/spotify-stream-player/stream";
import type { TrackData } from "@whois/chat-protocol/cards/track";
import { feedTrack, TIMEOUT_MS } from "./live-track";

/** How long after the last keystroke or answer it waits to post. */
export const QUIET_MS = 3_000;
/** When it opens the stream, after the page loads. */
export const FIRST_MS = 800;
/** How long after the page loads it keeps listening. */
export const WATCH_FOR = 30 * 60_000;
/** How often it looks for a quiet moment. */
const STEP_MS = 250;

export interface UnaskedOptions {
	/** Opens the stream. */
	open: (o: StreamOptions) => { close(): void };
	/** No answer running and nothing in the prompt line. */
	quiet: () => boolean;
	/** When the visitor last typed or an answer ended (performance.now()). */
	lastActive: () => number;
	/** A track card is already on the page. */
	shown: () => boolean;
	/** Draws the card as a turn of its own. */
	post: (d: TrackData) => void;
	hidden: () => boolean;
	/** Resolves when the tab is in view again (or the signal aborts). */
	visible: (signal: AbortSignal) => Promise<void>;
	signal: AbortSignal;
	now?: () => number;
	sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

const nap = (ms: number, signal: AbortSignal) =>
	new Promise<void>((resolve) => {
		if (signal.aborted) return resolve();
		const t = setTimeout(done, ms);
		function done() {
			clearTimeout(t);
			signal.removeEventListener("abort", done);
			resolve();
		}
		signal.addEventListener("abort", done, { once: true });
	});

/** Runs until it posts, gives up or the page goes. Resolves with what
 *  happened, for tests and the log. */
export async function unasked(o: UnaskedOptions): Promise<"posted" | "shown" | "no-answer" | "timed-out" | "stopped"> {
	const now = o.now ?? (() => performance.now());
	const sleep = o.sleep ?? nap;
	const { signal } = o;
	const until = now() + WATCH_FOR;
	/** The newest state, as a card. */
	let latest: TrackData | null = null;
	let heard = false;
	let failed = false;
	let feed: { close(): void } | undefined;
	const onState = (s: NowPlaying) => {
		heard = true;
		latest = feedTrack(s);
	};
	const onIdle = () => {
		feed = undefined;
	};
	const connect = () => {
		feed = heard
			? o.open({ onState, onIdle })
			: o.open({
					onState,
					onIdle,
					timeoutMs: TIMEOUT_MS,
					onTimeout: () => {
						failed = true;
						feed = undefined;
					},
				});
	};

	try {
		await sleep(FIRST_MS, signal);
		while (!signal.aborted) {
			if (o.shown()) return "shown";
			if (failed) return "no-answer";
			if (now() > until) return "timed-out";
			if (o.hidden()) {
				feed?.close();
				feed = undefined;
				await o.visible(signal);
				continue;
			}
			if (!feed) connect();
			const d = latest as TrackData | null;
			if (d?.playing && o.quiet() && now() - o.lastActive() >= QUIET_MS) {
				o.post(d);
				return "posted";
			}
			await sleep(STEP_MS, signal);
		}
		return "stopped";
	} finally {
		feed?.close();
	}
}
