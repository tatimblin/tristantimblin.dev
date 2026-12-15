// The now playing card, posted without being asked: soon after the page
// loads it asks the Worker (GET /now) whether anything is playing, and if
// something is, posts the card as a turn of its own (no question echoed)
// once the visitor has been quiet for QUIET_MS: nothing typed, no answer
// running, the prompt line empty. Typing or asking puts it off; it never
// lands in the middle of a question.
//
// Nothing playing: it looks again every IDLE_MS while the tab is in view, so
// music started after the page loaded still comes through, for up to
// WATCH_FOR. A hidden tab doesn't look; it looks again when it's back.
// The Worker failing backs off and gives up after MAX_FAILURES in a row.
//
// Once per page: after it posts, it's done. It also stops, posting nothing,
// once any track card is on the page (the visitor asked "what are you
// listening to?" first), and when the page goes.

export interface NowAnswer {
	playing: boolean;
	widget?: { kind: string; v: number; data: unknown; text: string };
	text: string;
}

/** How long after the last keystroke or answer it waits to post. */
export const QUIET_MS = 3_000;
/** The first look, after the page loads. */
export const FIRST_MS = 800;
/** How often it looks again while nothing plays. */
export const IDLE_MS = 60_000;
/** How long after the page loads it keeps looking. */
export const WATCH_FOR = 30 * 60_000;
/** An answer older than this is asked again before it's posted. */
export const FRESH_MS = 15_000;
export const MAX_FAILURES = 3;

export interface UnaskedOptions {
	/** GET /now. Throws when the Worker can't be reached or answers badly. */
	check: (signal: AbortSignal) => Promise<NowAnswer>;
	/** No answer running and nothing in the prompt line. */
	quiet: () => boolean;
	/** When the visitor last typed or an answer ended (performance.now()). */
	lastActive: () => number;
	/** A track card is already on the page. */
	shown: () => boolean;
	/** Draws the answer as a turn of its own. */
	post: (a: NowAnswer & { widget: NonNullable<NowAnswer["widget"]> }) => void;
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
export async function unasked(o: UnaskedOptions): Promise<"posted" | "shown" | "gave-up" | "timed-out" | "stopped"> {
	const now = o.now ?? (() => performance.now());
	const sleep = o.sleep ?? nap;
	const { signal } = o;
	const until = now() + WATCH_FOR;
	let failures = 0;
	await sleep(FIRST_MS, signal);
	while (!signal.aborted) {
		if (o.shown()) return "shown";
		if (now() > until) return "timed-out";
		if (o.hidden()) {
			await o.visible(signal);
			continue;
		}
		let a: NowAnswer;
		try {
			a = await o.check(signal);
			failures = 0;
		} catch {
			if (signal.aborted) break;
			if (++failures >= MAX_FAILURES) return "gave-up";
			await sleep(IDLE_MS * failures, signal);
			continue;
		}
		const asked = now();
		if (!a.playing || !a.widget) {
			await sleep(IDLE_MS, signal);
			continue;
		}
		// Playing: wait for a quiet moment, then post, unless the answer went
		// stale meanwhile (asked again first) or a card got there first.
		while (!signal.aborted && !o.shown()) {
			const idle = now() - o.lastActive();
			if (o.quiet() && idle >= QUIET_MS) break;
			await sleep(Math.max(250, QUIET_MS - idle), signal);
		}
		if (signal.aborted) break;
		if (o.shown()) return "shown";
		if (now() - asked > FRESH_MS) continue;
		o.post({ ...a, widget: a.widget });
		return "posted";
	}
	return "stopped";
}

/** GET <the /ask Worker's base>/now, as a check. */
export function nowChecker(base: string, fetchImpl: typeof fetch = fetch) {
	const url = `${base}/now`;
	return async (signal: AbortSignal): Promise<NowAnswer> => {
		const res = await fetchImpl(url, { signal, cache: "no-store" });
		if (!res.ok) throw new Error(`now HTTP ${res.status}`);
		const b = (await res.json()) as Partial<NowAnswer> | null;
		if (!b || typeof b.playing !== "boolean" || typeof b.text !== "string") throw new Error("now: bad answer");
		const w = b.widget;
		const widget = w && typeof w.kind === "string" && typeof w.v === "number" && typeof w.text === "string" ? w : undefined;
		return { playing: b.playing, text: b.text, ...(widget ? { widget } : {}) };
	};
}
