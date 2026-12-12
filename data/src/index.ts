// The data Worker: the only thing that binds the D1 database.
//
// - scheduled(): the hourly ListenBrainz run (music/collect.ts), logged in
//   the runs table.
// - RPC: the music tools, for the /ask Worker and the MCP server over a
//   service binding (`env.DATA.topMusic({...})`). They never get SQL.
// - fetch(): the same tools as read-only JSON, GET /v1/music/<tool>, for
//   checking by hand. Everything here is public on ListenBrainz anyway.

import { WorkerEntrypoint } from "cloudflare:workers";
import type { DB } from "./db";
import { collect } from "./music/collect";
import { client } from "./music/listenbrainz";
import { artistStory, BadInput, listeningHabits, listeningTrends, musicStatus, recentListening, topMusic } from "./music/tools";

export interface Env {
	DB: DB;
	LISTENBRAINZ_USER: string;
	LISTENBRAINZ_TOKEN?: string;
}

const TOOLS = {
	recent: (db: DB, q: Record<string, string>) => recentListening(db, { window: q.window }),
	top: (db: DB, q: Record<string, string>) => topMusic(db, { kind: q.kind, period: q.period, limit: q.limit === undefined ? undefined : Number(q.limit) }),
	artist: (db: DB, q: Record<string, string>) => artistStory(db, { name: q.name }),
	trends: (db: DB, q: Record<string, string>) => listeningTrends(db, { months: q.months === undefined ? undefined : Number(q.months) }),
	habits: (db: DB) => listeningHabits(db),
	status: (db: DB) => musicStatus(db),
} as const;

export default class Data extends WorkerEntrypoint<Env> {
	async scheduled() {
		const db = this.env.DB;
		const started = Math.floor(Date.now() / 1000);
		const { meta } = (await db.prepare("INSERT INTO runs (source, started_at) VALUES ('music', ?1)").bind(started).run()) as { meta: { last_row_id: number } };
		const finish = (ok: boolean, rows: number | null, error: string | null) =>
			db
				.prepare("UPDATE runs SET finished_at = ?1, ok = ?2, rows = ?3, error = ?4 WHERE id = ?5")
				.bind(Math.floor(Date.now() / 1000), ok ? 1 : 0, rows, error, meta.last_row_id)
				.run();
		try {
			const r = await collect(db, client(this.env.LISTENBRAINZ_USER, this.env.LISTENBRAINZ_TOKEN));
			await finish(true, r.listens, null);
			console.log(JSON.stringify({ event: "music_collect", pages: r.pages, listens: r.listens, status: r.status, counted: r.state.counted }));
		} catch (e) {
			await finish(false, null, String(e).slice(0, 500));
			throw e;
		}
	}

	async fetch(req: Request) {
		const url = new URL(req.url);
		const m = url.pathname.match(/^\/v1\/music\/([a-z]+)$/);
		const tool = m && Object.hasOwn(TOOLS, m[1]!) ? TOOLS[m[1] as keyof typeof TOOLS] : null;
		if (req.method !== "GET") return new Response("Method not allowed", { status: 405 });
		if (!tool) return Response.json({ error: "not found", tools: Object.keys(TOOLS) }, { status: 404 });
		try {
			const body = await tool(this.env.DB, Object.fromEntries(url.searchParams));
			return Response.json(body, { headers: { "cache-control": "public, max-age=300" } });
		} catch (e) {
			if (e instanceof BadInput) return Response.json({ error: e.message }, { status: 400 });
			throw e;
		}
	}

	// RPC, for the /ask and MCP Workers.
	recentListening(input: { window?: string }) {
		return recentListening(this.env.DB, input);
	}
	topMusic(input: { kind?: string; period?: string; limit?: number }) {
		return topMusic(this.env.DB, input);
	}
	artistStory(input: { name?: string }) {
		return artistStory(this.env.DB, input);
	}
	listeningTrends(input: { months?: number }) {
		return listeningTrends(this.env.DB, input);
	}
	listeningHabits() {
		return listeningHabits(this.env.DB);
	}
	musicStatus() {
		return musicStatus(this.env.DB);
	}
}
