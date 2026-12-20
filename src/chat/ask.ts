// The transport: one question to the /ask Worker by POST, its NDJSON events
// read as they arrive. A request is given up on (it throws) when the Worker
// can't be reached, doesn't start within FIRST_EVENT_MS, goes quiet for
// STALL_MS, takes past ANSWER_MS in all, or ends without `done`. Leaving the
// page, or a newer request, aborts its fetch; the Worker then stops the model.

import { decodeEvents, type AskEvent } from "@whois/chat-protocol/events";

/** The Worker's base URL: PUBLIC_ASK_URL, set at build time. Under
 *  automation (navigator.webdriver) a test may set `window.__chatAskUrl`
 *  first, to stream from a stub (tests/chat.spec.ts); a visitor's page never
 *  reads it. */
export const askUrl = () => {
	const test = navigator.webdriver ? (window as { __chatAskUrl?: unknown }).__chatAskUrl : undefined;
	const url = typeof test === "string" ? test : (import.meta.env.PUBLIC_ASK_URL as string | undefined);
	return url?.replace(/\/$/, "") || "";
};
/** How long the page waits for the Worker's first event (it sends `start`
 *  at once) before giving up. */
const FIRST_EVENT_MS = 4_000;
/** The longest quiet between two events: past the core's own longest wait
 *  (a model stream's 8s, worker/src/ai/converse.ts IDLE_MS). */
const STALL_MS = 12_000;
/** The most a whole answer may take. */
const ANSWER_MS = 45_000;

/** Asks the Worker at `base` (no base: it throws, as unreachable). `signal`
 *  is the page's: its abort ends any request in flight. */
export function asker(base: string, signal: AbortSignal) {
	/** The request in flight, if any. */
	let current: AbortController | undefined;
	/** One answer's events, in the session the page is in (look.ts), which
	 *  keeps the conversation: none, and the answer starts one. `from`: the
	 *  page's tag (shared.ts ASKER), so it skips its own turn on the
	 *  socket. Only time
	 *  spent waiting on the network counts toward the stall, not the
	 *  drawing. */
	return async function* ask(q: string, session: string | null = null, from?: string): AsyncGenerator<AskEvent> {
		if (!base) throw new Error("no PUBLIC_ASK_URL");
		const ctl = new AbortController();
		// A newer request supersedes this one.
		current?.abort();
		current = ctl;
		const giveUp = () => ctl.abort();
		signal.addEventListener("abort", giveUp, { signal: ctl.signal });
		const total = setTimeout(giveUp, ANSWER_MS);
		let quiet = setTimeout(giveUp, FIRST_EVENT_MS);
		try {
			const res = await fetch(`${base}/ask`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ q, ...(session ? { session } : {}), ...(from ? { from } : {}) }),
				signal: ctl.signal,
			});
			if (!res.ok || !res.body) throw new Error(`ask ${res.status}`);
			let done = false;
			for await (const e of decodeEvents(res.body)) {
				clearTimeout(quiet);
				if (e.type === "done") done = true;
				yield e;
				quiet = setTimeout(giveUp, STALL_MS);
			}
			if (!done) throw new Error("ask: the stream ended without done");
		} finally {
			clearTimeout(quiet);
			clearTimeout(total);
			ctl.abort();
			if (current === ctl) current = undefined;
		}
	};
}
