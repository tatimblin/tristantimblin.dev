// The Session Durable Object (src/session/do.ts) in memory, for tests and
// the eval stub: the same rules (src/session/core.ts SessionState) over
// Maps, with a clock to move. `fetch` is a 404 (no runtime to upgrade a
// socket); instead `attach` opens a stand-in socket on a session as do.ts
// accepts one (the cap, the catch-up after `after`), for the stub's real
// WebSockets (evals/stub.ts) and for tests. `told` hears every message the
// sockets are sent, with the session's id.

import type { SessionMessage } from "@whois/chat-protocol/session";
import { MAX_SOCKETS, SessionState, type SessionRecord, type StoredTurn } from "../src/session/core";
import type { SessionNamespace, SessionStub } from "../src/session/port";

/** A socket as a session sees it: where its messages go. */
export interface Sink {
	send(m: string): void;
}

export function memorySessions(clock: { now(): number } = { now: () => Date.now() }, told?: (m: SessionMessage, id: string) => void) {
	const records = new Map<string, SessionRecord>();
	const turns = new Map<string, Map<number, StoredTurn>>();
	const sockets = new Map<string, Set<Sink>>();
	const turnsOf = (id: string) => turns.get(id) ?? turns.set(id, new Map()).get(id)!;
	const rules = (id: string) =>
		new SessionState({
			get: () => records.get(id),
			put: (r) => void records.set(id, r),
			getTurn: (n) => turnsOf(id).get(n),
			putTurn: (t) => void turnsOf(id).set(t.n, structuredClone(t)),
			deleteTurn: (n) => void turnsOf(id).delete(n),
			turns: () => [...turnsOf(id).values()].map((t) => structuredClone(t)),
			told: (m) => {
				told?.(m, id);
				const msg = JSON.stringify(m);
				for (const s of sockets.get(id) ?? []) s.send(msg);
			},
			now: () => clock.now(),
		});
	const ns: SessionNamespace = {
		getByName: (id): SessionStub => Object.assign(rules(id), { fetch: async () => new Response("Not found", { status: 404 }) }),
	};
	/** Opens `sink` on session `id` as do.ts's fetch does: a 429 past the
	 *  cap, a 404 for none, else the catch-up sent and the sink kept until
	 *  `close`. */
	async function attach(id: string, sink: Sink, after = 0): Promise<{ status: 101; close(): void } | { status: 404 | 429 }> {
		const open = sockets.get(id) ?? sockets.set(id, new Set()).get(id)!;
		if (open.size >= MAX_SOCKETS) return { status: 429 };
		const hello = await rules(id).hello(after);
		if (!hello) return { status: 404 };
		open.add(sink);
		for (const m of hello) sink.send(JSON.stringify(m));
		return { status: 101, close: () => void open.delete(sink) };
	}
	return { ns, records, turns, attach, state: rules };
}
