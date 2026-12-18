// Moments, posted without being asked (the kinds and their ranks are in
// @whois/chat-protocol/moments): soon after the page loads it opens the feeds,
// and when something just happened (a track playing) it posts that card as a
// turn of its own (no question echoed) once the visitor has been quiet for
// QUIET_MS: nothing typed, no answer running, the prompt line empty. Typing or
// asking puts it off; it never lands in the middle of a question.
//
// Several can be alive at once. Each posts at most once a page, the highest
// rank first (the newest among equals), and only over a lower or equal rank
// still alive on the page; a lower one waits, and posts when what outranks it
// is over, if it's still alive itself. A card it outranked is left as it is.
// On load it waits up to SETTLE_MS for the feeds, so only the top one posts.

import { rankOf } from "@whois/chat-protocol/moments";

/** How long after the last keystroke or answer it waits to post. */
export const QUIET_MS = 3_000;
/** When it opens the feeds, after the page loads. */
export const FIRST_MS = 800;
/** How long after the feeds open it waits for all of them, at most, before
 *  the first post. */
export const SETTLE_MS = 1_500;
/** How often it looks for a quiet moment. */
const STEP_MS = 250;

/** Something that just happened, as a feed tells it. */
export interface Moment {
	kind: string;
	/** One post per key a page. */
	key: string;
	/** When it happened (ms, any clock the feeds share): the newest wins a tie. */
	at: number;
}

export interface MomentsOptions<M extends Moment> {
	/** Opens the feeds. */
	open: () => void;
	/** Every moment alive now, posted or not. */
	alive: () => M[];
	/** Every feed has answered, or given up. */
	settled: () => boolean;
	/** No answer running and nothing in the prompt line. */
	quiet: () => boolean;
	/** When the visitor last typed or an answer ended (performance.now()). */
	lastActive: () => number;
	/** Draws the card as a turn of its own. */
	post: (m: M) => void;
	hidden: () => boolean;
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

/** The one to post now, if any: the top one not yet posted, when it ranks at
 *  least as high as the newest posted one still alive. */
export function pick<M extends Moment>(alive: M[], posted: string[]): M | null {
	const byKey = new Map(alive.map((m) => [m.key, m]));
	const showing = posted.findLast((k) => byKey.has(k));
	const top = alive.filter((m) => !posted.includes(m.key)).sort((a, b) => rankOf(b.kind) - rankOf(a.kind) || b.at - a.at)[0];
	if (!top) return null;
	return showing === undefined || rankOf(top.kind) >= rankOf(byKey.get(showing)!.kind) ? top : null;
}

/** Runs until the page goes. */
export async function moments<M extends Moment>(o: MomentsOptions<M>): Promise<void> {
	const now = o.now ?? (() => performance.now());
	const sleep = o.sleep ?? nap;
	const { signal } = o;
	await sleep(FIRST_MS, signal);
	if (signal.aborted) return;
	o.open();
	const settleBy = now() + SETTLE_MS;
	const posted: string[] = [];
	while (!signal.aborted) {
		const ready = posted.length || o.settled() || now() >= settleBy;
		const m = ready && !o.hidden() && o.quiet() && now() - o.lastActive() >= QUIET_MS ? pick(o.alive(), posted) : null;
		if (m) {
			posted.push(m.key);
			o.post(m);
		}
		await sleep(STEP_MS, signal);
	}
}
