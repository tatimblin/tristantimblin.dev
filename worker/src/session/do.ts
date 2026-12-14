// The session's Durable Object: one instance per session id
// (SESSION.getByName(id)), SQLite-backed (wrangler.jsonc migration "v2").
// It keeps the session's record (core.ts) under one key, answers the
// Worker over RPC, and holds the open pages' live sockets (the hibernation
// API, so an idle socket costs nothing): every change is sent to each of
// them. An alarm at the expiry deletes the record and closes the sockets;
// every change moves it a full TTL on.

import { DurableObject } from "cloudflare:workers";
import type { SessionView, View } from "@whois/chat-protocol/session";
import { alive, changed, fresh, shown, type SessionRecord } from "./core";

const KEY = "session";

export class Session extends DurableObject {
	private async record(): Promise<SessionRecord | null> {
		return alive(await this.ctx.storage.get<SessionRecord>(KEY), Date.now());
	}

	private async save(r: SessionRecord): Promise<void> {
		await this.ctx.storage.put(KEY, r);
		await this.ctx.storage.setAlarm(r.expiresAt);
	}

	/** The view and its expiry, or null for a session that has expired or
	 *  never was. */
	async read(): Promise<SessionView | null> {
		const r = await this.record();
		return r ? shown(r) : null;
	}

	/** The view and its expiry, starting the session if it has expired or
	 *  never was (an agent's first message). Moves nothing on. */
	async open(): Promise<SessionView> {
		let r = await this.record();
		if (!r) {
			r = fresh(Date.now());
			await this.save(r);
		}
		return shown(r);
	}

	/** Changes the view (a new session if there was none), and tells every
	 *  open page. */
	async apply(patch: Partial<View>): Promise<SessionView> {
		const r = changed(await this.record(), patch, Date.now());
		await this.save(r);
		const msg = JSON.stringify(shown(r));
		for (const ws of this.ctx.getWebSockets()) {
			try {
				ws.send(msg);
			} catch {
				// a socket going away: the runtime closes it
			}
		}
		return shown(r);
	}

	/** The agent's conversation state in this session, if any. */
	async agentState(): Promise<unknown> {
		return (await this.record())?.agent ?? null;
	}

	/** Keeps the agent's newest conversation state (null drops it). Doesn't
	 *  move the expiry: only a change to the view does. A session that has
	 *  expired, or never was, keeps nothing. */
	async keepAgentState(state: unknown): Promise<void> {
		const r = await this.record();
		if (!r) return;
		const next: SessionRecord = { view: r.view, expiresAt: r.expiresAt };
		if (state != null) next.agent = state;
		await this.ctx.storage.put(KEY, next);
	}

	/** A page's live socket (the Worker has checked the origin and the id):
	 *  it gets the view at once, then every change. A session that has
	 *  expired is a 404. */
	async fetch(req: Request): Promise<Response> {
		if (req.headers.get("upgrade")?.toLowerCase() !== "websocket") return new Response("Expected a WebSocket", { status: 426 });
		const r = await this.record();
		if (!r) return new Response("Not found", { status: 404 });
		const { 0: client, 1: server } = new WebSocketPair();
		this.ctx.acceptWebSocket(server);
		server.send(JSON.stringify(shown(r)));
		return new Response(null, { status: 101, webSocket: client });
	}

	/** Pages only listen: anything they send is ignored. */
	async webSocketMessage(): Promise<void> {}

	async webSocketClose(ws: WebSocket, code: number): Promise<void> {
		try {
			ws.close(code === 1005 ? 1000 : code, "bye");
		} catch {
			// already closed
		}
	}

	/** The expiry: forget everything and close the sockets. A change since
	 *  the alarm was set has moved it on: set it again instead. */
	async alarm(): Promise<void> {
		const stored = await this.ctx.storage.get<SessionRecord>(KEY);
		if (stored && stored.expiresAt > Date.now()) return this.ctx.storage.setAlarm(stored.expiresAt);
		await this.ctx.storage.deleteAll();
		for (const ws of this.ctx.getWebSockets()) {
			try {
				ws.close(1000, "expired");
			} catch {
				// already closed
			}
		}
	}
}
