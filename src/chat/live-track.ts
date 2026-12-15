// What's playing, live, from the spotify-stream-player server's stream
// (@tristimb/spotify-stream-player/stream, the one the homepage's player
// opens): one connection per page, kept open while something wants it (the
// newest track card, or unasked.ts watching for music) and the tab is in
// view. The server sends a fresh reading to a visitor who opens it, then one
// each time the track, play/pause or the position changes.
//
// The newest track card is drawn live from it: its bar moves each second
// while the track plays, and a pause, a skip or the next song redraws it in
// place. A newer card freezes the one before it where it stood (it's a record
// of what was playing when it was asked), and so does its leaving the page or
// LIVE_FOR passing. A hidden tab closes the stream; the card catches up when
// it's back.
//
// A stream that never answers, within TIMEOUT_MS of opening, takes the live
// card out of the chat: nothing can keep it true.

import { stream, type StreamOptions } from "@tristimb/spotify-stream-player/stream";
import { trackFromStream, type TrackData } from "@whois/chat-protocol/cards/track";
import { drawTrack, progress } from "./cards/track";

/** How long a card stays live after it's drawn. */
export const LIVE_FOR = 30 * 60_000;
/** How long the stream has to send its first reading. */
export const TIMEOUT_MS = 8_000;

/** Opens the stream at a URL (`stream` from the package; a fake in tests). */
export type Open = (url: string, o: StreamOptions) => { close(): void };

export interface LiveTrackOptions {
	/** The stream's URL; null keeps cards ticking with no stream. */
	url: string | null;
	signal: AbortSignal;
	now?: () => number;
	open?: Open;
	/** setInterval / setTimeout and their clears, for tests. */
	every?: (fn: () => void, ms: number) => () => void;
	after?: (fn: () => void, ms: number) => () => void;
	/** Whether the page is in view, and a hook for when that changes. */
	hidden?: () => boolean;
	onVisibility?: (fn: () => void, signal: AbortSignal) => void;
	/** A card was taken out of the chat. */
	evicted?: () => void;
}

export function liveTracks(o: LiveTrackOptions) {
	const now = o.now ?? Date.now;
	const every = o.every ?? ((fn, ms) => {
		const t = setInterval(fn, ms);
		return () => clearInterval(t);
	});
	const after = o.after ?? ((fn, ms) => {
		const t = setTimeout(fn, ms);
		return () => clearTimeout(t);
	});
	const open = o.open ?? stream;
	const hidden = o.hidden ?? (() => document.hidden);

	/** The newest reading, as a card. */
	let latest: TrackData | null = null;
	/** The stream has sent a reading; it timed out before it ever did. */
	let heard = false;
	let failed = false;
	let feed: { close(): void } | undefined;
	/** The stream stays open until then (unix ms), while in view. */
	let until = 0;
	let stopHold: (() => void) | undefined;
	/** The live card, if any. */
	let live: { slot: HTMLElement; data: TrackData; stopTick?: () => void; expire?: () => void } | null = null;

	const closeFeed = () => {
		feed?.close();
		feed = undefined;
	};
	const freeze = () => {
		if (!live) return;
		live.stopTick?.();
		live.expire?.();
		live = null;
	};

	/** Draws the live card's data as of now, in place, keeping its stickers;
	 *  a tick swaps the bar and the times only. */
	const paint = (full: boolean) => {
		if (!live) return;
		if (!live.slot.isConnected) return freeze();
		const old = live.slot.querySelector<HTMLElement>(".chat-widget");
		if (!old) return freeze();
		if (!full) {
			const bar = progress(live.data, now());
			if (bar) old.querySelector(".chat-track")?.replaceWith(bar);
			return;
		}
		const fresh = drawTrack(live.data, now());
		fresh.dataset.kind = old.dataset.kind ?? "track@1";
		if (old.dataset.name) fresh.dataset.name = old.dataset.name;
		const stickers = [...old.querySelectorAll(".chat-sticker")];
		if (stickers.length) {
			fresh.append(...stickers);
			fresh.classList.add("has-sticker");
		}
		old.replaceWith(fresh);
	};

	/** The bar moves each second while the track plays and the tab is seen. */
	const tick = () => {
		if (!live) return;
		live.stopTick?.();
		live.stopTick = undefined;
		const d = live.data;
		if (!d.playing || !d.durationMs || d.progressMs === undefined || hidden()) return;
		live.stopTick = every(() => paint(false), 1000);
	};

	const connect = () => {
		if (!o.url || feed || failed || hidden() || now() >= until) return;
		const onState: StreamOptions["onState"] = (s) => {
			heard = true;
			const d = trackFromStream(s);
			if (!d) return;
			latest = d;
			if (!live) return;
			live.data = d;
			paint(true);
			tick();
		};
		const onIdle = () => (feed = undefined);
		// Only a stream that has never answered times out.
		feed = heard
			? open(o.url, { onState, onIdle })
			: open(o.url, {
					onState,
					onIdle,
					timeoutMs: TIMEOUT_MS,
					onTimeout: () => {
						failed = true;
						feed = undefined;
						if (!live) return;
						const { slot } = live;
						freeze();
						slot.remove();
						o.evicted?.();
					},
				});
	};

	/** Keeps the stream open for at least `ms` more. */
	const hold = (ms: number) => {
		if (o.signal.aborted) return;
		until = Math.max(until, now() + ms);
		stopHold?.();
		stopHold = after(() => now() >= until && closeFeed(), until - now());
		connect();
	};

	o.onVisibility?.(() => {
		if (hidden()) {
			closeFeed();
			live?.stopTick?.();
			if (live) live.stopTick = undefined;
		} else {
			paint(true);
			tick();
			connect();
		}
	}, o.signal);
	o.signal.addEventListener(
		"abort",
		() => {
			freeze();
			closeFeed();
			stopHold?.();
		},
		{ once: true },
	);

	return {
		hold,
		/** The newest reading, as a card; null before one comes. */
		latest: () => latest,
		/** The stream timed out without ever answering. */
		failed: () => failed,
		/** A track card was drawn in `slot`: it becomes the live one. */
		watch(slot: HTMLElement, data: TrackData) {
			if (o.signal.aborted) return;
			freeze();
			const l: NonNullable<typeof live> = { slot, data };
			live = l;
			l.expire = after(() => {
				l.expire = undefined;
				if (live === l) freeze();
			}, LIVE_FOR);
			// Asked again after a stream that never answered: try it again.
			failed = false;
			// An open stream already has the newest reading.
			if (latest && feed) {
				l.data = latest;
				paint(true);
			}
			tick();
			hold(LIVE_FOR);
		},
		/** The live card's slot, for tests. */
		get current() {
			return live?.slot ?? null;
		},
	};
}

export type LiveTracks = ReturnType<typeof liveTracks>;
