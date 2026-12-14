// The Session Durable Object (src/session/do.ts) in memory, for tests and
// the eval stub: the same rules (src/session/core.ts) over a Map, with a
// clock to move. No live sockets: `fetch` is a 404, and `sent` records what
// a socket would have been sent.

import type { SessionView, View } from "@whois/chat-protocol/session";
import { alive, changed, fresh, shown, type SessionRecord } from "../src/session/core";
import type { SessionNamespace, SessionStub } from "../src/session/port";

export function memorySessions(clock: { now(): number } = { now: () => Date.now() }) {
	const records = new Map<string, SessionRecord>();
	const sent: { id: string; view: SessionView }[] = [];
	const stub = (id: string): SessionStub => {
		const get = () => alive(records.get(id), clock.now());
		return {
			read: async () => {
				const r = get();
				return r ? shown(r) : null;
			},
			open: async () => {
				let r = get();
				if (!r) records.set(id, (r = fresh(clock.now())));
				return shown(r);
			},
			apply: async (patch: Partial<View>) => {
				const r = changed(get(), patch, clock.now());
				records.set(id, r);
				sent.push({ id, view: shown(r) });
				return shown(r);
			},
			agentState: async () => get()?.agent ?? null,
			keepAgentState: async (state: unknown) => {
				const r = get();
				if (!r) return;
				const next: SessionRecord = { view: r.view, expiresAt: r.expiresAt };
				if (state != null) next.agent = state;
				records.set(id, next);
			},
			fetch: async () => new Response("Not found", { status: 404 }),
		};
	};
	const ns: SessionNamespace = { getByName: stub };
	return { ns, records, sent };
}
