// The card layer (./cards: the frame and its parts, the theme and topics
// cards, their schemas, and what keeps a now playing card live) behind a
// dynamic import: loaded when the browser is first idle after the client
// starts, or by the first card that needs it. A load that fails (a phone's
// signal dropping) is tried again by itself, and the cards shown as text
// meanwhile are drawn when it comes in.

import type * as Cards from "./cards";

export type Layer = typeof Cards;

/** The kinds ./cards draws (its DRAWN's keys; cards.test.ts checks they
 *  match): only these wait for the layer, any other shows its text at once. */
export const DRAWN_KINDS: ReadonlySet<string> = new Set(["card@1", "theme@2", "topics@1"]);

let layer: Layer | null = null;
let loading: Promise<Layer> | undefined;
let failed = false;

/** The card layer, if it's in. */
export const cardsIn = () => layer;

/** The layer failed to load (offline, a deploy's chunk gone): a card shows
 *  its text at once, rather than hold a place that may never fill. */
export const cardsFailed = () => failed;

/** Cards shown as their text, to draw once the layer is in, oldest first. */
const waiting = new Set<(cards: Layer) => void>();

/** Calls `draw` when the layer comes in, for a card the failed load left as
 *  text. */
export const whenCards = (draw: (cards: Layer) => void) => void waiting.add(draw);

/** The waits before a failed load is tried again. After the last, only the
 *  next card, the network coming back or the page being looked at again
 *  tries (a chunk gone since a deploy never comes). */
const RETRY_MS = [1_000, 2_000, 4_000, 8_000, 16_000, 32_000];
let tries = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

const retry = () => {
	if (!document.hidden) void loadCards().catch(() => {});
};

/** Tries again when the network or the reader comes back, until it's in. */
function listen(on: boolean) {
	const set = on ? "addEventListener" : "removeEventListener";
	window[set]("online", retry);
	document[set]("visibilitychange", retry);
}

/** The card layer, loaded once (tried again on the next call, or by itself,
 *  if it failed). Who waits on it is called right after it's set, before any
 *  other work, so a card drawn meanwhile can't go ahead of a held one. */
export function loadCards(): Promise<Layer> {
	if (loading) return loading;
	clearTimeout(timer);
	const p = import("./cards");
	loading = p;
	p.then(
		(m) => {
			layer = m;
			if (failed) listen(false);
			failed = false;
			for (const draw of waiting) draw(m);
			waiting.clear();
		},
		() => {
			loading = undefined;
			failed = true;
			listen(true);
			if (tries < RETRY_MS.length) timer = setTimeout(retry, RETRY_MS[tries++]);
		},
	);
	return p;
}

/** How long an idle moment is waited for before the layer loads anyway,
 *  and the wait where there's no requestIdleCallback. */
const IDLE_TIMEOUT_MS = 2_000;
const NO_IDLE_MS = 200;

/** Loads the layer when the browser is first idle (no requestIdleCallback,
 *  as in Safari: after a short timeout), so a first card finds it in. */
export function prefetchCards() {
	const go = () => void loadCards().catch(() => {});
	if (typeof requestIdleCallback === "function") requestIdleCallback(go, { timeout: IDLE_TIMEOUT_MS });
	else setTimeout(go, NO_IDLE_MS);
}
