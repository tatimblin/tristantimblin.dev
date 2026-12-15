// The now playing card, kept live: its bar moves each second while the
// track plays, and it follows the spotify-stream-player server's stream
// (@tristimb/spotify-stream-player/stream, the one the homepage's player
// opens), so a pause, a skip or the next song redraws it in place. The
// server sends a fresh reading to a visitor who opens it, then one each time
// the track, play/pause or the position changes.
//
// Only the newest track card is live. A newer one freezes the one before it
// where it stood (it's a record of what was playing when it was asked), and
// so does its leaving the page, LIVE_FOR passing, or the tab going to the
// background (the stream closes; the card catches up when it's back).
//
// A card the stream never answers, within TIMEOUT_MS of opening, is taken
// out of the chat: nothing can keep it true.

import { stream, type NowPlaying, type StreamOptions } from "@tristimb/spotify-stream-player/stream";
import { cleanLine } from "@whois/chat-protocol/sanitize";
import { albumArt, TrackData } from "@whois/chat-protocol/cards/track";
import { drawTrack } from "./cards/track";

/** How long a card stays live after it's drawn. */
export const LIVE_FOR = 30 * 60_000;
/** How long the stream has to send its first state. */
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

const line = (s: string) => cleanLine(s, { collapse: true });

/** A stream state as the card's data, cleaned like the Worker cleans it;
 *  null when it has no track or doesn't fit. */
export function feedTrack(s: NowPlaying): TrackData | null {
	const track = line(s.track);
	if (!track) return null;
	const artists = line(s.artists);
	const album = line(s.album);
	const art = albumArt(s.cover, s.covers);
	const d = TrackData.safeParse({
		name: "spotify",
		title: s.playing ? "spotify · now playing" : "spotify · last played",
		track,
		...(artists ? { artists } : {}),
		...(album ? { album } : {}),
		...(s.url.startsWith("https://") ? { href: s.url } : {}),
		...(art ? { art } : {}),
		playing: s.playing,
		progressMs: Math.round(s.duration ? Math.min(s.progress, s.duration) : s.progress),
		at: Math.round(s.at),
		...(s.duration ? { durationMs: Math.round(s.duration) } : {}),
	});
	return d.success ? d.data : null;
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

	/** The live card, if any. */
	let live: {
		slot: HTMLElement;
		data: TrackData;
		/** The stream has sent a state for it. */
		heard: boolean;
		feed?: { close(): void };
		stopTick?: () => void;
		expire?: () => void;
	} | null = null;

	const closeFeed = () => {
		live?.feed?.close();
		if (live) live.feed = undefined;
	};
	const freeze = () => {
		if (!live) return;
		closeFeed();
		live.stopTick?.();
		live.expire?.();
		live = null;
	};
	const evict = () => {
		if (!live) return;
		const { slot } = live;
		freeze();
		slot.remove();
		o.evicted?.();
	};

	/** Draws the live card's data as of now, in place, keeping its stickers. */
	const paint = (full: boolean) => {
		if (!live) return;
		if (!live.slot.isConnected) return freeze();
		const fresh = drawTrack(live.data, now());
		const old = live.slot.querySelector<HTMLElement>(".chat-widget");
		if (!old) return freeze();
		if (!full) {
			// A tick: the bar and the times, in place.
			const bar = old.querySelector(".chat-track__bar");
			const next = fresh.querySelector(".chat-track__bar");
			const time = old.querySelector(".chat-track__time");
			if (!bar || !next || !time) return;
			for (const a of next.getAttributeNames()) bar.setAttribute(a, next.getAttribute(a)!);
			time.textContent = fresh.querySelector(".chat-track__time")?.textContent ?? "";
			return;
		}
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
		if (!live.data.playing || !live.data.durationMs || live.data.progressMs === undefined || hidden()) return;
		live.stopTick = every(() => paint(false), 1000);
	};

	const connect = () => {
		if (!live || !o.url || live.feed || hidden()) return;
		const l = live;
		const onState = (s: NowPlaying) => {
			if (live !== l) return;
			l.heard = true;
			const d = feedTrack(s);
			if (!d) return;
			l.data = d;
			paint(true);
			tick();
		};
		const onIdle = () => {
			l.feed = undefined;
		};
		// Only a card the stream has never answered is taken out; one it has
		// kept true stays where it last stood.
		l.feed = l.heard
			? open(o.url, { onState, onIdle })
			: open(o.url, { onState, onIdle, timeoutMs: TIMEOUT_MS, onTimeout: () => live === l && evict() });
	};

	o.onVisibility?.(() => {
		if (!live) return;
		if (hidden()) {
			closeFeed();
			live.stopTick?.();
			live.stopTick = undefined;
		} else {
			paint(true);
			tick();
			connect();
		}
	}, o.signal);
	o.signal.addEventListener("abort", freeze, { once: true });

	return {
		/** A track card was drawn in `slot`: it becomes the live one. */
		watch(slot: HTMLElement, data: TrackData) {
			if (o.signal.aborted) return;
			freeze();
			const l: NonNullable<typeof live> = { slot, data, heard: false };
			live = l;
			l.expire = after(() => {
				l.expire = undefined;
				if (live === l) freeze();
			}, LIVE_FOR);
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
