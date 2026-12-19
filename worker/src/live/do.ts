// The site's moments (@whois/chat-protocol/moments): one Durable Object for
// the whole site (LIVE.getByName("site")), SQLite-backed (wrangler.jsonc
// migration "v3"). It keeps the moments still alive under one key and holds
// /chat pages' sockets (the hibernation API, no timers or alarms, so an idle
// socket costs nothing): a page gets every live moment when it connects, then
// each new one. A moment's time left is sent with it, from this clock, so the
// page's own clock doesn't matter. One past its hold is never sent, and is
// dropped on the next put.

import { DurableObject } from "cloudflare:workers";
import { alive, withMoment, type LiveMessage, type StoredMoment } from "./core";

const KEY = "moments";

export class Live extends DurableObject {
	/** A moment happened (the same key again replaces it, and a single
	 *  kind's new one its older one): kept while it's alive, and sent to
	 *  every open page. One already over is dropped. */
	async put(m: StoredMoment): Promise<void> {
		const stored = (await this.ctx.storage.get<StoredMoment[]>(KEY)) ?? [];
		const now = alive(withMoment(stored, m), Date.now());
		await this.ctx.storage.put(KEY, now.map(({ leftMs: _, ...x }) => x));
		const sent = now.find((x) => x.key === m.key);
		if (!sent) return;
		const msg = JSON.stringify({ moments: [sent] } satisfies LiveMessage);
		for (const ws of this.ctx.getWebSockets()) {
			try {
				ws.send(msg);
			} catch {
				// a socket going away: the runtime closes it
			}
		}
	}

	/** A page's socket (the Worker has checked the origin): every moment
	 *  alive now, at once, then each new one. */
	async fetch(req: Request): Promise<Response> {
		if (req.headers.get("upgrade")?.toLowerCase() !== "websocket") return new Response("Expected a WebSocket", { status: 426 });
		const { 0: client, 1: server } = new WebSocketPair();
		this.ctx.acceptWebSocket(server);
		const ms = (await this.ctx.storage.get<StoredMoment[]>(KEY)) ?? [];
		server.send(JSON.stringify({ moments: alive(ms, Date.now()) } satisfies LiveMessage));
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
}
