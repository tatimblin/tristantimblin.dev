// How the Worker reaches sessions (the Session Durable Object, do.ts): the
// binding's shape, and the one session a request may use, made on first use.
//
// A request names its session (POST /ask's `session`, an A2A message's
// contextId) or doesn't. Tools reach it through ToolContext.session, which
// opens it only when called: a question that changes nothing makes none.
// A request that names no session (or a malformed id) gets a new one the
// first time a tool needs it, and the answer says which (`used`).

import { SessionId, type SessionView, type View } from "@whois/chat-protocol/session";
import { newSessionId } from "./core";

/** The Session Durable Object's RPC methods, as a stub gives them. */
export interface SessionStub {
	read(): Promise<SessionView | null>;
	open(): Promise<SessionView>;
	apply(patch: Partial<View>): Promise<SessionView>;
	agentState(): Promise<unknown>;
	keepAgentState(state: unknown): Promise<void>;
	fetch(req: Request): Promise<Response>;
}

/** The SESSION binding: one instance per session id, by name. */
export interface SessionNamespace {
	getByName(id: string): SessionStub;
}

/** A session as a tool sees it: its id, and the view to read or change. */
export interface SessionPort {
	id: string;
	read(): Promise<SessionView | null>;
	apply(patch: Partial<View>): Promise<SessionView>;
}

/** The id, if it is one. */
export const sessionId = (raw: unknown): string | null => (SessionId.safeParse(raw).success ? (raw as string) : null);

/** The request's session, opened on first use: the one it named, or a new
 *  one. `used()` is the session a tool touched (its id and the last view
 *  it saw), or null. Without a binding there's no session: `open` is
 *  undefined, and tools change only the page that asked. */
export function sessionFor(ns: SessionNamespace | undefined, named: unknown) {
	let id = sessionId(named);
	let last: SessionView | null = null;
	let touched = false;
	const open = ns
		? (): SessionPort => {
				id ??= newSessionId();
				touched = true;
				const stub = ns.getByName(id);
				const sid = id;
				return {
					id: sid,
					read: async () => (last = (await stub.read()) ?? last),
					apply: async (patch) => (last = await stub.apply(patch)),
				};
			}
		: undefined;
	return {
		open,
		/** The session a tool used this request, with its newest view, or null. */
		used: () => (touched && id && last ? { id, view: last } : null),
	};
}
