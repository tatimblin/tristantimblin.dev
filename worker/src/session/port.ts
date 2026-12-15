// How the Worker reaches sessions (the Session Durable Object, do.ts): the
// binding's shape, and the one session a request may use, made on first use.
//
// A request names its session (POST /ask's `session`, an A2A message's
// contextId) or doesn't. Tools reach it through ToolContext.session, which
// opens it only when called: a question that changes nothing makes none.
// A request that names no session (or a malformed id) gets a new one the
// first time a tool needs it, and the answer says which (`used`).

import { parseSessionId, type SessionView, type ViewPatch } from "@whois/chat-protocol/session";
import type { RequestSession } from "../core/ask";
import { newSessionId, type SessionStart } from "./core";

/** The Session Durable Object's RPC methods, as a stub gives them. */
export interface SessionStub {
	read(): Promise<SessionView | null>;
	begin(): Promise<SessionStart>;
	apply(patch: ViewPatch): Promise<SessionView>;
	finish(agent: unknown): Promise<SessionView | null>;
	fetch(req: Request): Promise<Response>;
}

/** The SESSION binding: one instance per session id, by name. */
export interface SessionNamespace {
	getByName(id: string): SessionStub;
}

/** The request's session: the one it named, or a new one. Without a
 *  binding there's none, and tools change only the page that asked. */
export function sessionFor(ns: SessionNamespace | undefined, named: unknown): RequestSession | undefined {
	if (!ns) return undefined;
	let id = parseSessionId(named);
	let last: SessionView | null = null;
	return {
		open() {
			const sid = (id ??= newSessionId());
			const stub = ns.getByName(sid);
			return { id: sid, apply: async (patch) => (last = await stub.apply(patch)) };
		},
		used: () => (id && last ? { id, view: last } : null),
	};
}
