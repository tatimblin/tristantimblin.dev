// The conversation's newest state (a `state` event: the transcript the
// Worker signed, worker/src/core/transcript.ts), sent with each question so
// a follow-up ("and the week before?") is understood. Kept in memory and in
// sessionStorage, so a reload keeps the conversation and a new tab starts
// one. The page never reads inside it.

import { SignedState } from "@whois/chat-protocol/transcript";

/** Where the conversation's state is kept for the tab. */
export const STATE_KEY = "chat-state";

export interface Conversation {
	get(): SignedState | null;
	/** Keeps `s`, or drops the state (null): the next question starts anew. */
	set(s: SignedState | null): void;
}

export function conversation(): Conversation {
	const read = (): SignedState | null => {
		try {
			const raw = sessionStorage.getItem(STATE_KEY);
			const p = raw ? SignedState.safeParse(JSON.parse(raw)) : null;
			return p?.success ? p.data : null;
		} catch {
			return null;
		}
	};
	let state = read();
	return {
		get: () => state,
		set(s) {
			state = s;
			try {
				if (s) sessionStorage.setItem(STATE_KEY, JSON.stringify(s));
				else sessionStorage.removeItem(STATE_KEY);
			} catch {
				// Storage off or full: memory holds it for the page.
			}
		},
	};
}
