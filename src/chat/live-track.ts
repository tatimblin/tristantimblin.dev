// The now playing card, kept live: its bar moves each second while the
// track plays, and it follows the same feed the homepage's player opens
// (the Cloud Run SSE server, src/widgets/now-playing/config.ts), so a pause,
// a skip or the next song redraws it in place.
//
// Only the newest track card is live. A newer one freezes the one before it
// where it stood (it's a record of what was playing when it was asked),
// and so does its leaving the page (`clear`), the tab going to the
// background (the feed closes; the bar catches up when it's back), or
// LIVE_FOR passing.
//
// The feed's first message can be old: the server replays the last state it
// saw, which goes stale while nobody is listening, and polls Spotify only
// once a visitor connects (5 s in, then every 2 s while playing). So a first
// message that disagrees with the card (another track, or playing vs not)
// is held: if the server's first poll changes nothing (no second message in
// HOLD_MS), it was right after all and the card takes it; a second message
// means it was stale, and the card takes the new one instead. Every later
// message is a real change: the server sends one only when the track,
// play/pause or the position (a scrub) changes. A reconnection (the
// EventSource's own, after a dropped stream) starts over with a replay, so
// its first message is held the same way.
//
// A playing reading that runs past the track's end is out of date
// (cards/track.ts `outOfDate`): the card stops moving and shows it as read,
// as paused, rather than sitting full at the end, and asks the Worker for a
// fresh reading (`refresh`, GET /now), again every REFRESH_MS until one comes
// or the feed sends one.

import { cleanLine } from "@whois/chat-protocol/sanitize";
import { albumArt, TrackData } from "@whois/chat-protocol/cards/track";
import { drawTrack, outOfDate } from "./cards/track";

/** How long a card stays live after it's drawn. */
export const LIVE_FOR = 30 * 60_000;
/** How long a disagreeing first message waits for a second one. */
export const HOLD_MS = 8_000;
/** How often an out-of-date card asks again for a fresh reading. */
export const REFRESH_MS = 20_000;
/** Errors in a row, with no message between, before the feed is given up. */
const MAX_ERRORS = 3;

/** What of an EventSource this uses. */
export interface Feed {
	onopen: ((e: unknown) => void) | null;
	onmessage: ((e: { data: string }) => void) | null;
	onerror: ((e: unknown) => void) | null;
	close(): void;
}

export interface LiveTrackOptions {
	/** The feed's URL; null keeps cards ticking with no feed. */
	url: string | null;
	signal: AbortSignal;
	now?: () => number;
	open?: (url: string) => Feed;
	/** setInterval / setTimeout and their clears, for tests. */
	every?: (fn: () => void, ms: number) => () => void;
	after?: (fn: () => void, ms: number) => () => void;
	/** A fresh reading (GET /now), for a card whose reading ran out of date;
	 *  null when there's none. Without it the card waits for the feed. */
	refresh?: (signal: AbortSignal) => Promise<TrackData | null>;
	/** Whether the page is in view, and a hook for when that changes. */
	hidden?: () => boolean;
	onVisibility?: (fn: () => void, signal: AbortSignal) => void;
}

/** A feed message (the fields @tristimb/spotify-stream-player reads) as the
 *  card's data, cleaned like the Worker cleans it; null when it has no
 *  track or doesn't fit. Its position is anchored on `time`, when the
 *  server measured it, as the homepage's player anchors it. */
export function feedTrack(raw: string, now: number): TrackData | null {
	let m: Record<string, unknown>;
	try {
		m = JSON.parse(raw);
	} catch {
		return null;
	}
	if (!m || typeof m !== "object") return null;
	const line = (s: unknown) => (typeof s === "string" ? cleanLine(s, { collapse: true }) : "");
	const track = line(m.track);
	if (!track) return null;
	const a = m.artists;
	const artists = Array.isArray(a)
		? a.map((x) => line(typeof x === "object" && x && "name" in x ? x.name : x)).filter(Boolean).join(", ")
		: line(a);
	const album = line(m.album);
	const art = albumArt(m.cover, m.covers);
	const playing = m.playing === true && m.destroy !== true;
	const whole = (n: unknown) => (typeof n === "number" && Number.isFinite(n) && n >= 0 ? Math.round(n) : undefined);
	const durationMs = whole(m.duration) || undefined;
	const progress = whole(m.progress);
	const measured = typeof m.time === "string" ? Date.parse(m.time) : NaN;
	const at = Number.isFinite(measured) && measured > 0 && measured <= now + 60_000 ? Math.round(measured) : now;
	const d = TrackData.safeParse({
		name: "spotify",
		title: playing ? "spotify · now playing" : "spotify · last played",
		track,
		...(artists ? { artists } : {}),
		...(album ? { album } : {}),
		...(typeof m.url === "string" && m.url.startsWith("https://") ? { href: m.url } : {}),
		...(art ? { art } : {}),
		playing,
		...(progress !== undefined ? { progressMs: durationMs ? Math.min(progress, durationMs) : progress, at } : {}),
		...(durationMs ? { durationMs } : {}),
	});
	return d.success ? d.data : null;
}

/** The track card in a GET /now answer, or null. */
export function answerTrack(a: { widget?: { kind: string; data: unknown } }): TrackData | null {
	if (a.widget?.kind !== "track@1") return null;
	const d = TrackData.safeParse(a.widget.data);
	return d.success ? d.data : null;
}

/** Whether two snapshots show the same thing: the track and whether it plays. */
const same = (a: TrackData, b: TrackData) => a.track === b.track && (a.artists ?? "") === (b.artists ?? "") && a.playing === b.playing;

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
	const open = o.open ?? ((url) => new EventSource(url) as unknown as Feed);
	const hidden = o.hidden ?? (() => document.hidden);

	/** The live card, if any. */
	let live: {
		slot: HTMLElement;
		data: TrackData;
		until: number;
		stopTick?: () => void;
		feed?: Feed;
		/** The feed's first message, while it waits to be confirmed. */
		held?: { data: TrackData; drop: () => void };
		messages: number;
		errors: number;
		/** A fresh reading is being asked for, or will be (its cancel). */
		asking?: boolean;
		retry?: () => void;
		/** Freezes it at `until`, ticking or not. */
		expire?: () => void;
	} | null = null;

	const closeFeed = () => {
		if (!live) return;
		live.held?.drop();
		live.held = undefined;
		live.feed?.close();
		live.feed = undefined;
	};
	const freeze = () => {
		if (!live) return;
		closeFeed();
		live.stopTick?.();
		live.retry?.();
		live.expire?.();
		live = null;
	};

	/** Draws the live card's data as of now, in place, keeping its stickers. */
	const paint = (full: boolean) => {
		if (!live) return;
		if (!live.slot.isConnected || now() > live.until) return freeze();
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

	/** Asks for a fresh reading while the live one is out of date. */
	const refresh = () => {
		const l = live;
		if (!l || !o.refresh || l.asking || hidden() || now() > l.until || !outOfDate(l.data, now())) return;
		l.asking = true;
		l.retry?.();
		l.retry = undefined;
		const done = (d: TrackData | null) => {
			if (live !== l) return;
			l.asking = false;
			// The feed may have brought a fresh one meanwhile.
			if (!outOfDate(l.data, now())) return;
			if (d && !outOfDate(d, now())) return take(d);
			l.retry = after(() => {
				l.retry = undefined;
				refresh();
			}, REFRESH_MS);
		};
		o.refresh(o.signal).then(done, () => done(null));
	};

	/** A second of the bar; a reading that just ran out of date is drawn
	 *  still and the bar stops. */
	const step = () => {
		if (!live) return;
		if (!outOfDate(live.data, now())) return paint(false);
		live.stopTick?.();
		live.stopTick = undefined;
		paint(true);
		refresh();
	};

	/** The bar moves each second while the track plays and the tab is seen. */
	const tick = () => {
		if (!live) return;
		live.stopTick?.();
		live.stopTick = undefined;
		if (!live.data.playing || !live.data.durationMs || live.data.progressMs === undefined || hidden()) return;
		if (outOfDate(live.data, now())) return refresh();
		live.stopTick = every(step, 1000);
	};

	const take = (d: TrackData) => {
		if (!live) return;
		live.data = d;
		paint(true);
		tick();
	};

	const connect = () => {
		if (!live || !o.url || live.feed || hidden() || now() > live.until) return;
		const l = live;
		l.messages = 0;
		l.errors = 0;
		const feed = open(o.url);
		l.feed = feed;
		// Each (re)connection starts with the server's replay, which may be old.
		feed.onopen = () => {
			l.messages = 0;
			l.held?.drop();
			l.held = undefined;
		};
		feed.onmessage = (e) => {
			if (live !== l) return feed.close();
			l.errors = 0;
			const d = feedTrack(e.data, now());
			l.messages++;
			if (!d) return;
			if (l.messages === 1) {
				// Agreeing: the card stands, unless it had no position to move
				// (then the feed's snapshot), or no cover (then just the cover).
				if (same(d, l.data)) {
					if (l.data.progressMs === undefined && d.progressMs !== undefined) return take(d);
					if (!l.data.art && d.art) return take({ ...l.data, art: d.art });
					return;
				}
				// Held until the server's first poll says whether it's stale.
				l.held = { data: d, drop: after(() => {
					const h = l.held;
					l.held = undefined;
					if (h && live === l) take(h.data);
				}, HOLD_MS) };
				return;
			}
			l.held?.drop();
			l.held = undefined;
			take(d);
		};
		feed.onerror = () => {
			if (live !== l) return feed.close();
			if (++l.errors >= MAX_ERRORS) closeFeed();
		};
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
			const l: NonNullable<typeof live> = { slot, data, until: now() + LIVE_FOR, messages: 0, errors: 0 };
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
