// How the Worker reaches sessions (the Session Durable Object, do.ts): the
// binding's shape, and the session a request's turn runs in.
//
// A request names its session (POST /ask's `session`, an A2A message's
// contextId) or doesn't, and gets a new one: every question runs in a
// session (handler.ts converse begins and finishes its turn there). Tools
// reach it through ToolContext.session, to change its view.

import type { SessionView, ViewPatch } from "@whois/chat-protocol/session";
import type { AskEvent } from "@whois/chat-protocol/events";
import type { RequestSession } from "../core/ask";
import type { Begun } from "./core";

/** The Session Durable Object's RPC methods, as a stub gives them. */
export interface SessionStub {
	read(): Promise<SessionView | null>;
	replay(): Promise<SessionView | null>;
	begin(q: string, from?: string, create?: boolean): Promise<Begun>;
	relay(n: number, events: AskEvent[]): Promise<void>;
	finish(n: number, state?: unknown): Promise<SessionView | null>;
	apply(patch: ViewPatch): Promise<SessionView>;
	fetch(req: Request): Promise<Response>;
}

/** The SESSION binding: one instance per session id, by name. */
export interface SessionNamespace {
	getByName(id: string): SessionStub;
}

/** The session turn `n` runs in, as the core sees it: its id, when it
 *  expires, and its view for a tool that changes it. */
export function requestSession(stub: SessionStub, id: string, begun: { n: number; view: SessionView }): RequestSession {
	return { id, turn: begun.n, expiresAt: begun.view.expiresAt, open: () => ({ id, apply: (patch) => stub.apply(patch) }) };
}
