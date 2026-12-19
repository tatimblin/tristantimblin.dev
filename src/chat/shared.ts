// The conversation as everyone on the link has it: the turns this page
// didn't ask, drawn into the same log, with the same renderer
// (transcript.ts), as the page's own answers. A session (look.ts) brings
// them two ways: GET /session/<id> on opening a link (`replay`: every turn
// kept, drawn at once, without the typing), and the live socket (`heard`:
// each turn's start, its events in batches as the answer streams, and its
// end). Another page's question and answer, an agent's, cards and all,
// appear here as they happen.
//
// The page's own turns it draws from its own answer (client.ts), so the
// socket's copy of them is skipped: the answer's `session` event says
// which turn is the page's (`mine`). Until it has (`hold`), what the
// socket brings is held back, so the page's own turn is never drawn twice.
//
// A turn the socket starts again (`start`: its events so far, as the
// socket opens or reopens, catching up) is drawn again from the top, so a
// page that read a turn mid-answer and then hears it whole draws it once.
//
// One turn at a time holds the session: `running` says another page's is
// in flight, and `idle` waits for it to end (or, if the socket never
// says, for a while), for a question that has to wait its turn.

import { parseEvent } from "@whois/chat-protocol/events";
import type { SessionTurn, TurnMessage } from "@whois/chat-protocol/session";
import type { Transcript, Turn } from "./transcript";

/** How long a question waits for another turn's end it never hears of,
 *  and the least it waits when none is known to be running. */
export const IDLE_FALLBACK_MS = 15_000;
export const IDLE_MIN_MS = 750;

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
	/** The page asked turn `n`: skipped on the socket; `done` once its own
	 *  answer has ended. */
	mine(n: number, done?: boolean): void;
	/** Holds the socket's turns back while the page's own question hasn't
	 *  said which turn it is; `release` draws them. */
	hold(): void;
	release(): void;
	/** The newest turn that this page has whole, with every one before it:
	 *  the socket's catch-up sends what's after. */
	after(): number;
	/** Another page's turn is in flight. */
	running(): boolean;
	/** Resolves when another page's turn ends, or after IDLE_MIN_MS with
	 *  none running (the socket may not have told of it yet: then it waits
	 *  on), and after IDLE_FALLBACK_MS at the most. */
	idle(signal: AbortSignal): Promise<void>;
	/** Forgets everything (`clear`: the log is cleared, the session left). */
	reset(): void;
}

export function shared(chat: Pick<Transcript, "turn">, opts: { changed: () => void; said?: (words: string) => void }): Shared {
	const turns = new Map<number, Drawn>();
	const own = new Map<number, boolean>();
	let held: TurnMessage[] | null = null;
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

	function heard(m: TurnMessage) {
		if (held) return void held.push(m);
		if (own.has(m.n)) return;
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
	}

	return {
		replay(list) {
			for (const t of [...list].sort((a, b) => a.n - b.n)) {
				if (own.has(t.n) || turns.has(t.n)) continue;
				const d = open(t.n, t.q);
				draw(d, t.events, true);
				if (t.done) end(d, t.cut);
			}
			opts.changed();
		},
		heard,
		mine(n, done = false) {
			own.set(n, done);
		},
		hold() {
			held ??= [];
		},
		release() {
			const h = held;
			held = null;
			for (const m of h ?? []) heard(m);
		},
		after() {
			const all = new Map<number, boolean>([...[...turns].map(([n, d]) => [n, d.done] as const), ...own]);
			let upTo = 0;
			for (const n of [...all.keys()].sort((a, b) => a - b)) {
				if (!all.get(n)) break;
				upTo = n;
			}
			return upTo;
		},
		running,
		idle(signal) {
			return new Promise<void>((resolve) => {
				let timer: ReturnType<typeof setTimeout> | undefined;
				const go = () => {
					clearTimeout(timer);
					waiters.delete(go);
					signal.removeEventListener("abort", go);
					resolve();
				};
				waiters.add(go);
				signal.addEventListener("abort", go, { once: true });
				timer = setTimeout(() => (running() ? (timer = setTimeout(go, IDLE_FALLBACK_MS - IDLE_MIN_MS)) : go()), IDLE_MIN_MS);
			});
		},
		reset() {
			turns.clear();
			own.clear();
			held = null;
			for (const w of [...waiters]) w();
		},
	};
}
