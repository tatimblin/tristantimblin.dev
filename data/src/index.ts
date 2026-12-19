// The data Worker: the only thing that binds the D1 database. Everything
// here is derived from the sources in src/sources.ts.
//
// - scheduled(): one cron, every TICK minutes, runs the source whose run is
//   due on Pacific clock time (src/source.ts Run), logs it in the runs
//   table, then rebuilds its snapshot. The runs never share a tick, so each
//   source has an invocation to itself.
// - RPC: `call(source, tool, input)`, for the /ask Worker and the MCP server
//   over a service binding. They never get SQL.
// - fetch(), read-only but for the webhooks:
//   GET /v1/<source>/<tool>?...   a tool, for checking by hand
//   GET /v1/snapshot/<source>     the widget file the site build pulls
//                                 (JSON, or the source's snapshotType),
//                                 as the last run stored it
//   POST /v1/<source>/webhook     a push from outside (hevy's workouts,
//                                 github's releases): the source checks
//                                 its own auth, 200 at once, work after

import { WorkerEntrypoint } from "cloudflare:workers";
import { due } from "./schedule";
import { BadInput, type Ctx, type Env, type Input, type Source } from "./source";
import { SOURCES } from "./sources";

const byName = new Map(SOURCES.map((s) => [s.name, s]));

/** One source's tool by name. Own keys only: `tools` is a plain object, so
 * "constructor" or "toString" would otherwise resolve to a prototype member. */
function toolOf(source: string, tool: string) {
	const s = byName.get(source);
	return s && Object.hasOwn(s.tools, tool) ? s.tools[tool] : undefined;
}

/** A tool's context: now, read once per call. */
const ctx = (): Ctx => ({ now: Math.floor(Date.now() / 1000) });

async function sha256(text: string) {
	const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
	return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Runs one source's job, logged in the runs table, then its snapshot. */
export async function run(env: Env, s: Source, now = Math.floor(Date.now() / 1000)) {
	const db = env.DB;
	const { meta } = (await db.prepare("INSERT INTO runs (source, started_at) VALUES (?1, ?2)").bind(s.name, now).run()) as { meta: { last_row_id: number } };
	const finish = (ok: boolean, rows: number | null, error: string | null) =>
		db
			.prepare("UPDATE runs SET finished_at = ?1, ok = ?2, rows = ?3, error = ?4 WHERE id = ?5")
			.bind(Math.floor(Date.now() / 1000), ok ? 1 : 0, rows, error, meta.last_row_id)
			.run();
	try {
		const out = await s.collect(env, now);
		if (s.snapshot) {
			// A string is a non-JSON file (snapshotType); the column is still `json`.
			const snap = await s.snapshot(db, now);
			const json = typeof snap === "string" ? snap : JSON.stringify(snap);
			await db
				.prepare("INSERT OR REPLACE INTO snapshots (source, json, hash, built_at) VALUES (?1, ?2, ?3, ?4)")
				.bind(s.name, json, await sha256(json), now)
				.run();
		}
		await finish(true, out.rows, null);
		console.log(JSON.stringify({ event: "collect", source: s.name, rows: out.rows, note: out.note }));
	} catch (e) {
		await finish(false, null, String(e).slice(0, 500));
		console.error(JSON.stringify({ event: "collect_failed", source: s.name, error: String(e) }));
		throw e;
	}
}

export default class Data extends WorkerEntrypoint<Env> {
	async scheduled(controller: { scheduledTime: number }) {
		const now = Math.floor(controller.scheduledTime / 1000);
		const failed: string[] = [];
		for (const d of due(controller.scheduledTime)) await run(this.env, d.source, now).catch(() => failed.push(d.source.name));
		if (failed.length) throw new Error(`failed: ${failed.join(", ")}`);
	}

	async fetch(req: Request) {
		const url = new URL(req.url);
		const hook = url.pathname.match(/^\/v1\/([a-z-]+)\/webhook$/);
		const source = hook && req.method === "POST" ? byName.get(hook[1]!) : undefined;
		if (source?.webhook) {
			// Answer at once (Hevy wants a 200 within 5 s, and drops a hook that
			// keeps failing); the work, and any failure of it, comes after.
			const work = await source.webhook(this.env, req, Math.floor(Date.now() / 1000));
			if (!work) return new Response("Unauthorized", { status: 401 });
			if (work instanceof Response) return work;
			this.ctx.waitUntil(work().catch((e) => console.error(JSON.stringify({ event: "webhook_failed", source: source.name, error: String(e) }))));
			return new Response("OK");
		}
		if (req.method !== "GET") return new Response("Method not allowed", { status: 405 });
		const snap = url.pathname.match(/^\/v1\/snapshot\/([a-z-]+)$/);
		if (snap) {
			const row = await this.env.DB.prepare("SELECT json, hash, built_at FROM snapshots WHERE source = ?1")
				.bind(snap[1])
				.first<{ json: string; hash: string; built_at: number }>();
			if (!row) return Response.json({ error: "no snapshot" }, { status: 404 });
			return new Response(row.json, {
				headers: { "content-type": byName.get(snap[1]!)?.snapshotType ?? "application/json; charset=utf-8", etag: `"${row.hash}"`, "x-built-at": new Date(row.built_at * 1000).toISOString() },
			});
		}
		const m = url.pathname.match(/^\/v1\/([a-z-]+)\/([a-z_-]+)$/);
		const tool = m ? toolOf(m[1]!, m[2]!) : undefined;
		if (!tool) return Response.json({ error: "not found", tools: SOURCES.map((s) => `${s.name}: ${Object.keys(s.tools).join(", ")}`) }, { status: 404 });
		try {
			const body = await tool(this.env.DB, Object.fromEntries(url.searchParams), ctx(), this.env);
			return Response.json(body, { headers: { "cache-control": "public, max-age=300" } });
		} catch (e) {
			if (e instanceof BadInput) return Response.json({ error: e.message }, { status: 400 });
			throw e;
		}
	}

	/** RPC: one tool of one source. */
	call(source: string, tool: string, input: Input = {}) {
		const t = toolOf(source, tool);
		if (!t) throw new BadInput(`no tool ${source}.${tool}`);
		return t(this.env.DB, input, ctx(), this.env);
	}
}
