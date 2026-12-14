// POST /a2a: the /chat agent for other agents, over A2A (protocol 0.3,
// JSON-RPC 2.0). One method, message/send: a user message's text parts are
// the question, answered as /ask answers it (handler.ts converse: the same
// tools, the model behind the same limits and budget), and the reply is a
// Message, its words as a text part and each card as a data part.
//
// The SESSION is the conversation: the message's contextId is a session id
// (a new session when it names none, or one that isn't). The session keeps
// the agent's signed conversation state, so a follow-up is understood, and
// its tools act in it: set_theme changes the view of every page open on
// the session's link. Every reply carries that link (metadata.link) and
// the session's view, so an agent can hand a person the page it's
// changing. Sessions expire a day after their last change.
//
// Not yet: streaming (message/stream), tasks, push notifications. The page
// shows the session's view, not the agent's turns.
// TODO(a2a): draw an agent's turns live on the pages open on its session
// (the Session Durable Object's sockets already carry the view), and let a
// visitor hand their page's session to an agent (a "share" link).

import { headingText, MAX_QUESTION } from "@whois/chat-protocol/events";
import { converse, readBody, type Deps, type Env } from "./handler";
import { newSessionId } from "./session/core";
import { sessionId } from "./session/port";

const VERSION = "2.0";

/** JSON-RPC's error codes, and A2A's. */
const PARSE = -32700;
const INVALID_REQUEST = -32600;
const NO_METHOD = -32601;
const INVALID_PARAMS = -32602;
const UNSUPPORTED = -32004;

type RpcId = string | number | null;

const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type" };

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

export async function a2a(req: Request, env: Env, deps: Deps): Promise<Response> {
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

	// The session: the one named, or a new one, opened now so its link works.
	const contextId = sessionId(msg.contextId) ?? newSessionId();
	const stub = env.SESSION?.getByName(contextId);
	let state: unknown;
	let view: unknown;
	try {
		if (stub) {
			view = await stub.open();
			state = (await stub.agentState()) ?? undefined;
		}
	} catch {
		// The session can't be reached: this message stands alone.
	}

	const signal = req.signal ?? new AbortController().signal;
	const { events } = await converse(req, env, deps, { q: msg.q, state, session: contextId, signal });
	const paragraphs = new Map<string, string>();
	const parts: { kind: "data"; data: Record<string, unknown> }[] = [];
	let next: unknown;
	for await (const e of events) {
		if (e.type === "text") paragraphs.set(e.id, (paragraphs.get(e.id) ?? "") + e.delta);
		else if (e.type === "heading") paragraphs.set(e.id, headingText(e));
		else if (e.type === "limit" || e.type === "error" || e.type === "note") paragraphs.set(`${e.type}${paragraphs.size}`, e.text);
		else if (e.type === "widget" && e.data !== undefined) parts.push({ kind: "data", data: { kind: e.kind, v: e.v, data: e.data, text: e.text } });
		else if (e.type === "state") next = e.state;
	}
	if (stub) {
		try {
			if (next !== undefined) await stub.keepAgentState(next);
			view = (await stub.read()) ?? view;
		} catch {
			// The next message starts the conversation over.
		}
	}
	const words = [...paragraphs.values()].map((p) => p.trim()).filter(Boolean).join("\n\n");
	const site = (env.SITE_URL ?? "https://tristantimblin.dev").replace(/\/$/, "");
	return reply({
		jsonrpc: VERSION,
		id,
		result: {
			kind: "message",
			role: "agent",
			messageId: crypto.randomUUID(),
			contextId,
			parts: [{ kind: "text", text: words || "…" }, ...parts],
			metadata: { ...(stub ? { link: `${site}/chat/?s=${contextId}` } : {}), ...(view ? { session: view } : {}) },
		},
	});
}
