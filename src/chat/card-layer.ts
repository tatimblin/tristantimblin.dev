// The card layer (./cards: the frame and its parts, the theme and topics
// cards, their schemas, and what keeps a now playing card live) behind a
// dynamic import: loaded when the browser is first idle after the client
// starts, or by the first card that needs it.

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

/** The card layer, loaded once (tried again on the next call if it
 *  failed). Who waits on it is called right after it's set, before any
 *  other work, so a card drawn meanwhile can't go ahead of a held one. */
export function loadCards(): Promise<Layer> {
	if (loading) return loading;
	const p = import("./cards");
	loading = p;
	p.then(
		(m) => {
			layer = m;
			failed = false;
		},
		() => {
			loading = undefined;
			failed = true;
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
