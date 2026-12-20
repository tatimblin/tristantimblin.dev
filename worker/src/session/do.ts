// The session's Durable Object: one instance per session id
// (SESSION.getByName(id)), SQLite-backed (wrangler.jsonc migration "v2").
// It keeps the session's record (core.ts) under one key and each kept turn
// under its own (`turn:<n>`, so no value nears the 128 KiB cap), answers
// the Worker over RPC, and holds the open pages' live sockets (the
// hibernation API, so an idle socket costs nothing): every message (a
// change to the view, a turn's start, batches and end) is sent to each of
// them. An alarm at the expiry deletes everything and closes the sockets;
// every change moves it a full TTL on.

import { DurableObject } from "cloudflare:workers";
import { AFTER_PARAM, type ViewPatch } from "@whois/chat-protocol/session";
import type { AskEvent } from "@whois/chat-protocol/events";
import { SessionState, type SessionRecord, type StoredTurn } from "./core";

const KEY = "session";
const TURN = "turn:";

export class Session extends DurableObject {
	/** The session's rules (core.ts) over this object's storage: a save
	 *  moves the alarm to the expiry, a message goes to every open page. */
	private readonly rules = new SessionState({
		get: () => this.ctx.storage.get<SessionRecord>(KEY),
		put: async (r) => {
			await this.ctx.storage.put(KEY, r);
			await this.ctx.storage.setAlarm(r.expiresAt);
		},
		getTurn: (n) => this.ctx.storage.get<StoredTurn>(`${TURN}${n}`),
		putTurn: (t) => this.ctx.storage.put(`${TURN}${t.n}`, t),
		deleteTurn: async (n) => void (await this.ctx.storage.delete(`${TURN}${n}`)),
		turns: async () => [...(await this.ctx.storage.list<StoredTurn>({ prefix: TURN })).values()],
		told: (m) => {
			const msg = JSON.stringify(m);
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
	replay() {
		return this.rules.replay();
	}
	begin(q: string, from?: string, create?: boolean) {
		return this.rules.begin(q, from, create);
	}
	relay(n: number, events: AskEvent[]) {
		return this.rules.relay(n, events);
	}
	finish(n: number, state?: unknown) {
		return this.rules.finish(n, state);
	}
	apply(patch: ViewPatch) {
		return this.rules.apply(patch);
	}

	/** A page's live socket (the Worker has checked the origin and the id):
	 *  the view and the turns after `?after=` at once, then every message.
	 *  A session that has expired is a 404; one with MAX_SOCKETS open, a 429. */
	async fetch(req: Request): Promise<Response> {
		if (req.headers.get("upgrade")?.toLowerCase() !== "websocket") return new Response("Expected a WebSocket", { status: 426 });
		const after = Number(new URL(req.url).searchParams.get(AFTER_PARAM)) || 0;
		const o = await this.rules.open(this.ctx.getWebSockets().length, after);
		if ("status" in o) return new Response(o.status === 429 ? "Too many open pages" : "Not found", { status: o.status });
		const { 0: client, 1: server } = new WebSocketPair();
		this.ctx.acceptWebSocket(server);
		for (const m of o.hello) server.send(JSON.stringify(m));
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
