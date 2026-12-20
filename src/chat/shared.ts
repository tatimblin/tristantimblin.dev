// The conversation as everyone on the link has it: the turns this page
// didn't ask, drawn into the same log, with the same renderer
// (transcript.ts), as the page's own answers. A session (look.ts) brings
// them two ways: GET /session/<id> on opening a link (`replay`: every turn
// kept, drawn at once, without the typing), and the live socket (`heard`:
// each turn's start, its events in batches as the answer streams, and its
// end).
//
// The page draws its own turns from its own answer (client.ts). Each
// question carries the page's random tag (`ASKER`), which the session
// stamps on that turn, so its copy on the socket or in a replay is skipped.
//
// A turn the socket starts again (`start`: its events so far, as the
// socket opens or reopens, catching up) is drawn again from the top, so a
// page that read a turn mid-answer and then hears it whole draws it once.
//
// One turn at a time holds the session: `running` says another page's is
// in flight, and `idle` waits for a question that has to wait its turn.

import { parseEvent } from "@whois/chat-protocol/events";
import type { SessionTurn, TurnMessage } from "@whois/chat-protocol/session";
import type { Transcript, Turn } from "./transcript";

/** How long a question told busy waits before asking again, unless it
 *  hears the turn end first: the least the first time (the socket may not
 *  have told of that turn yet), the longer after it, or while a turn is
 *  known to be running (the page may not hear its end: a socket that gave
 *  up, or was refused). */
export const IDLE_MIN_MS = 750;
export const IDLE_FALLBACK_MS = 15_000;

/** This page's tag, sent with every question it asks (ask.ts): 16 random
 *  base64url characters, new for each page load. */
export const ASKER = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(12))))
	.replace(/\+/g, "-")
	.replace(/\//g, "_");

interface Drawn {
	turn: Turn;
	/** Its draws, one after another. */
	chain: Promise<void>;
	done: boolean;
}

export interface Shared {
	/** The turns GET /session/<id> kept, drawn at once. */
	replay(turns: SessionTurn[]): void;
	/** A turn message from the socket. */
	heard(m: TurnMessage): void;
	/** The newest turn that this page has whole, with every one before it
	 *  that it knows: the socket's catch-up sends what's after. */
	after(): number;
	/** Another page's turn is in flight. */
	running(): boolean;
	/** Resolves when another page's turn ends, or after IDLE_MIN_MS (the
	 *  first wait, none known running) or IDLE_FALLBACK_MS (`again`, or one
	 *  known running). */
	idle(signal: AbortSignal, again?: boolean): Promise<void>;
	/** Forgets the turns' numbering (the page left its session, or joined
	 *  another); what's drawn stays. */
	forget(): void;
}

export function shared(chat: Pick<Transcript, "turn">, opts: { changed: () => void; said?: (words: string) => void; asker?: string }): Shared {
	const asker = opts.asker ?? ASKER;
	const turns = new Map<number, Drawn>();
	const waiters = new Set<() => void>();

	const draw = (d: Drawn, events: unknown[], instant: boolean) => {
		const list = events.flatMap((e) => parseEvent(e) ?? []);
		if (list.length) d.chain = d.chain.then(async () => {
			for (const e of list) await d.turn.draw(e, { instant });
		});
	};
	const end = (d: Drawn, cut = false) => {
		if (d.done) return;
		d.done = true;
		d.chain = d.chain.then(() => {
			if (cut) d.turn.note("(the rest of this answer wasn't kept)");
			const words = d.turn.end();
			opts.said?.(words);
			opts.changed();
		});
		for (const w of [...waiters]) w();
	};
	const running = () => [...turns.values()].some((d) => !d.done);
	const open = (n: number, q: string) => {
		let d = turns.get(n);
		if (!d) turns.set(n, (d = { turn: chat.turn(q, true), chain: Promise.resolve(), done: false }));
		return d;
	};

	return {
		replay(list) {
			for (const t of [...list].sort((a, b) => a.n - b.n)) {
				if (t.from === asker || turns.has(t.n)) continue;
				const d = open(t.n, t.q);
				draw(d, t.events, true);
				if (t.done) end(d, t.cut);
			}
			opts.changed();
		},
		heard(m) {
			if (m.from === asker) return;
			const had = turns.get(m.n);
			const d = open(m.n, m.q);
			if (m.start && had) {
				// Caught up: the whole turn so far, again, in place of what was drawn.
				d.chain = d.chain.then(() => d.turn.reset());
				d.done = false;
			}
			draw(d, m.events, !!m.start && m.events.length > 0);
			if (m.end) end(d);
			opts.changed();
		},
		after() {
			let upTo = 0;
			for (const n of [...turns.keys()].sort((a, b) => a - b)) {
				if (!turns.get(n)!.done) break;
				upTo = n;
			}
			return upTo;
		},
		running,
		idle(signal, again = false) {
			return new Promise<void>((resolve) => {
				const go = () => {
					clearTimeout(timer);
					waiters.delete(go);
					signal.removeEventListener("abort", go);
					resolve();
				};
				const timer = setTimeout(go, again || running() ? IDLE_FALLBACK_MS : IDLE_MIN_MS);
				waiters.add(go);
				signal.addEventListener("abort", go, { once: true });
			});
		},
		forget() {
			turns.clear();
			for (const w of [...waiters]) w();
		},
	};
}
