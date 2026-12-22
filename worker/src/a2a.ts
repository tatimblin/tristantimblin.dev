// POST /a2a: the /chat agent for other agents, over A2A (protocol 0.3,
// JSON-RPC 2.0). One method, message/send: a user message's text parts are
// the question, answered as /ask answers it (handler.ts converse, passed in: the same
// tools, the model behind the same limits and budget), and the reply is a
// Message, its words as a text part and each card as a data part.
//
// The SESSION is the conversation: the message's contextId is a session id
// (a new session when it names none, or one that isn't), and the turn runs
// there as a page's does (handler.ts converse): the session keeps the
// signed conversation state, so a follow-up is understood; every page open
// on the session's link draws the agent's question and answer live; and
// its tools act in it: set_theme changes the view of every page on the
// link. A page and an agent on one id are one conversation. Every reply
// carries that link (metadata.link) and the session's view, so an agent
// can hand a person the page it's talking in. Sessions expire a day after
// their last change. A message sent while another turn holds the session
// is answered with the busy line, and asks nothing.
//
// Not yet: streaming (message/stream), tasks, push notifications.

import { MAX_QUESTION } from "@whois/chat-protocol/events";
import { parseSessionId, SESSION_PARAM, type SessionView } from "@whois/chat-protocol/session";
import { readBody } from "./body";
import { shown } from "./core/ask";
import type { Asked, Conversed, Env } from "./handler";
import { SITE_ORIGIN } from "./sources/posts";
import { newSessionId } from "./session/core";

const VERSION = "2.0";

/** JSON-RPC's error codes, and A2A's. */
const PARSE = -32700;
const INVALID_REQUEST = -32600;
const NO_METHOD = -32601;
const INVALID_PARAMS = -32602;
const UNSUPPORTED = -32004;

type RpcId = string | number | null;

/** Open to any origin: an agent's, and the agent card's (handler.ts). */
export const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type" };

const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { ...CORS, "cache-control": "no-store" } });
const fail = (id: RpcId, code: number, message: string) => reply({ jsonrpc: VERSION, id, error: { code, message } });

/** A message/send's params: the question (its text parts, joined) and the
 *  context named, or why they don't fit. */
function messageOf(params: unknown): { q: string; contextId?: unknown } | string {
	const m = (params as { message?: unknown } | null)?.message as
		| { role?: unknown; parts?: unknown; contextId?: unknown }
		| undefined;
	if (!m || typeof m !== "object") return "params.message is required";
	if (m.role !== "user") return "message.role must be user";
	if (!Array.isArray(m.parts)) return "message.parts must be a list";
	const text = m.parts
		.flatMap((p: unknown) => {
			const part = p as { kind?: unknown; text?: unknown };
			return part && part.kind === "text" && typeof part.text === "string" ? [part.text] : [];
		})
		.join("\n")
		.trim();
	if (!text) return "the message has no text part";
	if (text.length > MAX_QUESTION) return `questions are capped at ${MAX_QUESTION} characters`;
	return { q: text, ...(m.contextId != null ? { contextId: m.contextId } : {}) };
}

/** POST /a2a. `converse` answers one question as /ask does (handler.ts). */
export async function a2a(req: Request, env: Env, converse: (a: Asked) => Promise<Conversed>): Promise<Response> {
	if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: { ...CORS, "access-control-allow-methods": "POST", "access-control-max-age": "86400" } });
	if (req.method !== "POST") return new Response("Method not allowed", { status: 405, headers: CORS });
	const text = await readBody(req);
	if (text === "too big") return fail(null, INVALID_REQUEST, "request too large");
	let rpc: { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown };
	try {
		rpc = JSON.parse(text);
	} catch {
		return fail(null, PARSE, "not JSON");
	}
	const id: RpcId = typeof rpc?.id === "string" || typeof rpc?.id === "number" ? rpc.id : null;
	if (!rpc || rpc.jsonrpc !== VERSION || typeof rpc.method !== "string") return fail(id, INVALID_REQUEST, "expected a JSON-RPC 2.0 request");
	if (rpc.method === "message/stream" || rpc.method.startsWith("tasks/")) return fail(id, UNSUPPORTED, `${rpc.method} isn't supported: use message/send`);
	if (rpc.method !== "message/send") return fail(id, NO_METHOD, `no method ${rpc.method}`);
	const msg = messageOf(rpc.params);
	if (typeof msg === "string") return fail(id, INVALID_PARAMS, msg);

	// The session: the one named, or a new one (its turn begins there, so
	// its link works from this reply on); an expired one is replaced.
	const named = parseSessionId(msg.contextId) ?? newSessionId();
	const signal = req.signal ?? new AbortController().signal;
	const words = shown(["limit", "error", "note", "busy"], "\n\n");
	// The cards as they ended, by id: one replaced (show's swap) is sent as
	// its last version, one removed not at all.
	const cards = new Map<string, { kind: "data"; data: Record<string, unknown> }>();
	const asked = await converse({ q: msg.q, session: named, signal });
	// A context that expired goes on in a new session: the reply names it.
	const contextId = asked.session?.id ?? named;
	for await (const e of asked.events) {
		words.see(e);
		if (e.type === "remove") cards.delete(e.id);
		else if (e.type === "widget") {
			if (e.data === undefined) cards.delete(e.id);
			else cards.set(e.id, { kind: "data", data: { kind: e.kind, v: e.v, data: e.data, text: e.text } });
		}
	}
	const parts = [...cards.values()];
	let view: SessionView | null = null;
	try {
		// The view the turn left (a theme it set).
		view = (await asked.session?.stub.read()) ?? null;
	} catch {
		// unreachable: the reply goes without it
	}
	const stub = asked.session;
	const site = (env.SITE_URL ?? SITE_ORIGIN).replace(/\/$/, "");
	return reply({
		jsonrpc: VERSION,
		id,
		result: {
			kind: "message",
			role: "agent",
			messageId: crypto.randomUUID(),
			contextId,
			parts: [{ kind: "text", text: words.text() || "…" }, ...parts],
			metadata: { ...(stub ? { link: `${site}/?${SESSION_PARAM}=${contextId}` } : {}), ...(view ? { session: view } : {}) },
		},
	});
}
