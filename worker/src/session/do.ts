// The session's Durable Object: one instance per session id
// (SESSION.getByName(id)), SQLite-backed (wrangler.jsonc migration "v2").
// It keeps the session's record (core.ts) under one key, answers the
// Worker over RPC, and holds the open pages' live sockets (the hibernation
// API, so an idle socket costs nothing): every change is sent to each of
// them. An alarm at the expiry deletes the record and closes the sockets;
// every change moves it a full TTL on.

import { DurableObject } from "cloudflare:workers";
import type { ViewPatch } from "@whois/chat-protocol/session";
import { SessionState, shown, type SessionRecord } from "./core";

const KEY = "session";

export class Session extends DurableObject {
	/** The session's rules (core.ts) over this object's storage: a save
	 *  moves the alarm to the expiry, a change goes to every open page. */
	private readonly rules = new SessionState({
		get: () => this.ctx.storage.get<SessionRecord>(KEY),
		put: async (r) => {
			await this.ctx.storage.put(KEY, r);
			await this.ctx.storage.setAlarm(r.expiresAt);
		},
		told: (v) => {
			const msg = JSON.stringify(v);
			for (const ws of this.ctx.getWebSockets()) {
				try {
					ws.send(msg);
				} catch {
					// a socket going away: the runtime closes it
				}
			}
		},
		now: () => Date.now(),
	});

	read() {
		return this.rules.read();
	}
	begin() {
		return this.rules.begin();
	}
	apply(patch: ViewPatch) {
		return this.rules.apply(patch);
	}
	finish(agent: unknown) {
		return this.rules.finish(agent);
	}

	/** A page's live socket (the Worker has checked the origin and the id):
	 *  it gets the view at once, then every change. A session that has
	 *  expired is a 404. */
	async fetch(req: Request): Promise<Response> {
		if (req.headers.get("upgrade")?.toLowerCase() !== "websocket") return new Response("Expected a WebSocket", { status: 426 });
		const r = await this.rules.record();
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
