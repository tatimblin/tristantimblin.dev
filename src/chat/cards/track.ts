// track@1 as DOM, in the terminal's face: the album's cover as a small square
// tile, beside it the track as the headline (linked to Spotify) and its
// artists and album; under them how far in, drawn as a text bar the way a
// terminal draws a download, "[■■■■■■■■■······] 1:12 / 3:51", squares then
// light dots (chat.css draws
// the characters; the element is a progressbar for a screen reader). Drawn as of
// now: a playing track's position is its progressMs moved on by the time
// since `at`, so a card drawn a few seconds after the read is still right.
// The live part (moving the bar each second, following the feed) is
// ../live-track.ts, which redraws the card with this.

import { h, mono } from "@whois/design-system/dom";
import { track, type TrackData } from "@whois/chat-protocol/cards/track";
import { caption, headline, renderer, widgetCard } from "./card";

/** The cover tile's side, in CSS pixels. */
export const ART_PX = 64;

/** "1:12", "1:02:03". */
export function clock(ms: number): string {
	const s = Math.max(0, Math.floor(ms / 1000));
	const two = (n: number) => String(n).padStart(2, "0");
	return s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`;
}

/** How far past the track's end a playing reading may run before it's out
 *  of date. A song that ends is followed within a couple of seconds by the
 *  next one's reading; one that runs further was taken a while ago (a
 *  replayed or cached reading, another song long since begun). */
export const END_GRACE_MS = 3_000;

/** Whether a playing reading, moved on to `now`, has run past the track's
 *  end: it no longer says where the track is, or even which track. */
export function outOfDate(d: Pick<TrackData, "playing" | "progressMs" | "durationMs" | "at">, now: number): boolean {
	if (!d.playing || !d.at || d.progressMs === undefined || !d.durationMs) return false;
	return d.progressMs + Math.max(0, now - d.at) > d.durationMs + END_GRACE_MS;
}

/** Where the track is at `now` (unix ms): progressMs, moved on since `at`
 *  while it plays, never past its end. An out-of-date reading isn't moved:
 *  it stays where it was read, so the bar doesn't sit full at the end.
 *  Undefined without a position. */
export function position(d: Pick<TrackData, "playing" | "progressMs" | "durationMs" | "at">, now: number): number | undefined {
	if (d.progressMs === undefined) return undefined;
	const moved = d.playing && d.at && !outOfDate(d, now) ? Math.max(0, now - d.at) : 0;
	const ms = d.progressMs + moved;
	return d.durationMs ? Math.min(ms, d.durationMs) : ms;
}

/** The bar and the times, or null when the card has no length to measure by. */
function progress(d: TrackData, now: number): HTMLElement | null {
	if (!d.durationMs) return null;
	const at = position(d, now) ?? 0;
	const share = Math.min(1, at / d.durationMs);
	const bar = h("div", {
		class: "chat-track__bar",
		role: "progressbar",
		"aria-label": "how far into the track",
		"aria-valuemin": 0,
		"aria-valuemax": Math.round(d.durationMs / 1000),
		"aria-valuenow": Math.floor(at / 1000),
		"aria-valuetext": `${clock(at)} of ${clock(d.durationMs)}`,
		style: `--track-at: ${share.toFixed(4)}`,
	}, h("span", { class: "chat-track__line" }));
	const time = mono({ variant: "value", size: 1, tone: "secondary", class: "chat-track__time" }, `${clock(at)} / ${clock(d.durationMs)}`);
	// An out-of-date reading is drawn as paused: still, in the quieter fill.
	return h("div", { class: d.playing && !outOfDate(d, now) ? "chat-track is-playing" : "chat-track" }, bar, time);
}

/** The card at `now` (unix ms). */
export function drawTrack(d: TrackData, now = Date.now()): HTMLElement {
	const by = [d.artists, d.album].filter(Boolean).join(" · ");
	// Decorative: the album is named in the caption.
	const art = d.art ? h("img", { class: "chat-track__art", src: d.art, alt: "", width: ART_PX, height: ART_PX, loading: "lazy", decoding: "async" }) : null;
	const meta = h("div", { class: "chat-track__meta" }, headline(d.track, undefined, d.href), by ? caption(by) : null);
	return widgetCard(d.title, h("div", { class: "chat-track__head" }, art, meta), progress(d, now));
}

export const trackCard = renderer(track, (d) => drawTrack(d));
