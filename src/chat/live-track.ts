// What's playing, live, from the spotify-stream-player server's stream
// (@tristimb/spotify-stream-player/stream, the one the homepage's player
// opens): one connection per page, open only while something on screen
// wants it: the newest live track card, scrolled into view, or moments.ts
// watching for music, with the tab in view. A card scrolled away, cleared
// or frozen, with nothing else waiting, closes it at once. The server sends
// a fresh reading to a visitor who opens it, then one each time the track,
// play/pause or the position changes.
//
// The newest track part is drawn live from it: its bar moves each second
// while the track plays, and a pause, a skip or the next song redraws the
// part in place (`[data-part=track]`, not the card around it; a card that is
// the track's alone takes the reading's title too: "last played"). A newer card freezes the one before it where it stood (it's a record
// of what was playing when it was asked), and so does its leaving the page or
// LIVE_FOR passing. A hidden tab or a card scrolled out of view closes the
// stream and stops the bar; the card catches up when it's back.
//
// A stream that never answers, within TIMEOUT_MS of opening, takes the live
// card out of the chat: nothing can keep it true.
//
// It comes with the card layer (./cards/index.ts), which draws the card, so
// it's never a wait of its own.

import { stream, type StreamOptions } from "@tristimb/spotify-stream-player/stream";
import { trackFromStream, type TrackData } from "@whois/chat-protocol/cards/track";
import type { TrackPart } from "@whois/chat-protocol/parts/track";
import { progress, trackPart } from "./cards/track";

/** A live track: a track part's data, with its card's title when the card
 *  is the track's alone (a stream reading's, as `trackFromStream` makes it,
 *  always has one). */
export type LiveTrack = Omit<TrackPart, "type"> & Partial<Pick<TrackData, "title">>;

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
	/** Calls `fn` when `el` scrolls into or out of view (an
	 *  IntersectionObserver); returns a stop. Unset: always in view. */
	onSight?: (el: HTMLElement, fn: (seen: boolean) => void) => () => void;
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
	/** moments.ts wants the stream until then (unix ms). */
	let watchUntil = 0;
	let stopHold: (() => void) | undefined;
	/** The live card, if any; `own`: the card is the track's alone, so its title is the reading's. */
	let live: { slot: HTMLElement; data: LiveTrack; own: boolean; seen: boolean; stopTick?: () => void; expire?: () => void; unsee?: () => void } | null = null;
	/** Something on screen wants the stream. */
	const wanted = () => !!live?.seen || now() < watchUntil;

	const closeFeed = () => {
		feed?.close();
		feed = undefined;
	};
	const freeze = () => {
		if (!live) return;
		live.stopTick?.();
		live.expire?.();
		live.unsee?.();
		live = null;
	};
	/** Opens the stream if something wants it, closes it if nothing does. */
	const settle = () => (wanted() ? connect() : closeFeed());
	/** The live card stops being live: frozen, and the stream closes unless
	 *  moments.ts still waits on it. */
	const drop = () => {
		freeze();
		settle();
	};

	/** Draws the live part's data as of now, in place;
	 *  a tick swaps the bar and the times only. */
	const paint = (full: boolean) => {
		if (!live) return;
		if (!live.slot.isConnected) return drop();
		const old = live.slot.querySelector<HTMLElement>('[data-part="track"]');
		if (!old) return drop();
		if (!full) {
			const bar = progress(live.data, now());
			if (bar) old.querySelector(".chat-track")?.replaceWith(bar);
			return;
		}
		old.replaceWith(trackPart(live.data, now()));
		const title = live.own && live.data.title && live.slot.querySelector(".ds-card-header__title");
		if (title && title.textContent !== live.data.title) title.textContent = live.data.title!;
	};

	/** The bar moves each second while the track plays and the card is seen. */
	const tick = () => {
		if (!live) return;
		live.stopTick?.();
		live.stopTick = undefined;
		const d = live.data;
		if (!d.playing || !d.durationMs || d.progressMs === undefined || hidden() || !live.seen) return;
		live.stopTick = every(() => paint(false), 1000);
	};

	const connect = () => {
		if (!o.url || feed || failed || hidden() || !wanted()) return;
		const onState: StreamOptions["onState"] = (s) => {
			heard = true;
			const d = trackFromStream(s);
			if (!d) return;
			latest = d;
			if (!live) return;
			// The stream knows nothing of his history with the track: the
			// card keeps the Worker's line while the same track plays.
			const same = live.data.history && live.data.track === d.track && live.data.artists === d.artists;
			live.data = same ? { ...d, history: live.data.history } : d;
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
						drop();
						slot.remove();
						o.evicted?.();
					},
				});
	};

	/** moments.ts wants the stream for `ms` more; 0 lets it go. */
	const hold = (ms: number) => {
		if (o.signal.aborted) return;
		watchUntil = now() + ms;
		stopHold?.();
		stopHold = ms > 0 ? after(settle, ms) : undefined;
		settle();
	};

	/** The tab or the card came into or went out of view. */
	const refresh = () => {
		if (live?.seen && !hidden()) paint(true);
		tick();
		if (hidden()) closeFeed();
		else settle();
	};
	o.onVisibility?.(refresh, o.signal);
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
		/** The page was cleared: no card is live any more. */
		drop,
		/** The newest reading, as a card; null before one comes. */
		latest: () => latest,
		/** The stream timed out without ever answering. */
		failed: () => failed,
		/** A track part was drawn in `slot`: it becomes the live one. With a
		 *  `title`, the card is the track's alone. */
		watch(slot: HTMLElement, data: LiveTrack) {
			if (o.signal.aborted) return;
			freeze();
			const l: NonNullable<typeof live> = { slot, data, own: data.title !== undefined, seen: true };
			live = l;
			l.unsee = o.onSight?.(slot, (seen) => {
				if (live !== l || l.seen === seen) return;
				l.seen = seen;
				refresh();
			});
			l.expire = after(() => {
				l.expire = undefined;
				if (live === l) drop();
			}, LIVE_FOR);
			// Asked again after a stream that never answered: try it again.
			failed = false;
			// An open stream already has the newest reading.
			if (latest && feed) {
				l.data = latest;
				paint(true);
			}
			tick();
			connect();
		},
		/** The live card's slot, for tests. */
		get current() {
			return live?.slot ?? null;
		},
	};
}

export type LiveTracks = ReturnType<typeof liveTracks>;
