// The card layer (./cards: the frame, its part renderers, and the theme
// and topics cards, with their schemas) is the client's largest part that
// neither the first paint nor a question needs: it's loaded by a dynamic
// import, when the browser is first idle after the client starts
// (`prefetchCards`), or by the first card to draw if that comes sooner.
// Meanwhile a card's place is held by a block of about its height
// (./card-size.ts, transcript.ts), and the words, the tool lines and the
// suggestions draw as they come.

import type * as Cards from "./cards";

type Layer = typeof Cards;

/** The kinds ./cards draws (its DRAWN's keys; cards.test.ts checks they
 *  match): only these wait for the layer, any other shows its text at once. */
export const DRAWN_KINDS: ReadonlySet<string> = new Set(["card@1", "theme@2", "topics@1"]);

let layer: Layer | null = null;
let loading: Promise<Layer> | undefined;

/** The card layer, if it's in. */
export const cardsIn = () => layer;

/** The card layer, loaded once (tried again on the next call if it failed). */
export function loadCards(): Promise<Layer> {
	loading ??= import("./cards").then(
		(m) => (layer = m),
		(err: unknown) => {
			loading = undefined;
			throw err;
		},
	);
	return loading;
}

/** How long an idle moment is waited for before the layer loads anyway. */
const IDLE_TIMEOUT_MS = 2_000;

/** Loads the layer when the browser is first idle (no requestIdleCallback,
 *  as in Safari: after a short timeout), so a first card finds it in. */
export function prefetchCards() {
	const go = () => void loadCards().catch(() => {});
	if (typeof requestIdleCallback === "function") requestIdleCallback(go, { timeout: IDLE_TIMEOUT_MS });
	else setTimeout(go, 200);
}
