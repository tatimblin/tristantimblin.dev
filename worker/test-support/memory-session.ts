// The Session Durable Object (src/session/do.ts) in memory, for tests and
// the eval stub: the same rules (src/session/core.ts SessionState) over a
// Map, with a clock to move. No live sockets: `fetch` is a 404; `told`
// hears what the sockets would have been sent.

import type { SessionView } from "@whois/chat-protocol/session";
import { SessionState, type SessionRecord } from "../src/session/core";
import type { SessionNamespace } from "../src/session/port";

export function memorySessions(clock: { now(): number } = { now: () => Date.now() }, told?: (v: SessionView) => void) {
	const records = new Map<string, SessionRecord>();
	const ns: SessionNamespace = {
		getByName: (id) =>
			Object.assign(new SessionState({ get: () => records.get(id), put: (r) => void records.set(id, r), told, now: () => clock.now() }), {
				fetch: async () => new Response("Not found", { status: 404 }),
			}),
	};
	return { ns, records };
}
