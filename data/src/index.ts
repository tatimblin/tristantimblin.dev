// The data Worker: the only thing that binds the D1 database. Everything
// here is derived from the sources in src/sources.ts.
//
// - scheduled(): runs each source whose cron fired, logs it in the runs
//   table, then rebuilds its snapshot. One source failing doesn't stop the
//   others.
// - RPC: `call(source, tool, input)`, for the /ask Worker and the MCP server
//   over a service binding. They never get SQL.
// - fetch(), read-only:
//   GET /v1/<source>/<tool>?...   a tool, for checking by hand
//   GET /v1/snapshot/<source>     the widget file the site build pulls
//                                 (JSON, or the source's snapshotType);
//                                 built on request for a source with no
//                                 collect (its job runs elsewhere)

import { WorkerEntrypoint } from "cloudflare:workers";
import { BadInput, type Env, type Input, type Source } from "./source";
import { SOURCES } from "./sources";

const byName = new Map(SOURCES.map((s) => [s.name, s]));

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
		const r = await s.collect!(env, now);
		if (s.snapshot) {
			// A string is the file itself (snapshotType); the column is still `json`.
			const out = await s.snapshot(db, now);
			const json = typeof out === "string" ? out : JSON.stringify(out);
			await db
				.prepare("INSERT OR REPLACE INTO snapshots (source, json, hash, built_at) VALUES (?1, ?2, ?3, ?4)")
				.bind(s.name, json, await sha256(json), now)
				.run();
		}
		await finish(true, r.rows, null);
		console.log(JSON.stringify({ event: "collect", source: s.name, rows: r.rows, note: r.note }));
	} catch (e) {
		await finish(false, null, String(e).slice(0, 500));
		console.error(JSON.stringify({ event: "collect_failed", source: s.name, error: String(e) }));
		throw e;
	}
}

export default class Data extends WorkerEntrypoint<Env> {
	async scheduled(controller: { cron: string }) {
		const due = SOURCES.filter((s) => s.collect && s.cron === controller.cron);
		const failed: string[] = [];
		for (const s of due) await run(this.env, s).catch(() => failed.push(s.name));
		if (failed.length) throw new Error(`failed: ${failed.join(", ")}`);
	}

	async fetch(req: Request) {
		if (req.method !== "GET") return new Response("Method not allowed", { status: 405 });
		const url = new URL(req.url);
		const snap = url.pathname.match(/^\/v1\/snapshot\/([a-z-]+)$/);
		if (snap) {
			const s = byName.get(snap[1]!);
			if (s?.snapshot && !s.collect) {
				const now = Math.floor(Date.now() / 1000);
				const json = JSON.stringify(await s.snapshot(this.env.DB, now));
				return new Response(json, {
					headers: {
						"content-type": "application/json; charset=utf-8",
						etag: `"${await sha256(json)}"`,
						"x-built-at": new Date(now * 1000).toISOString(),
						"cache-control": "public, max-age=60",
					},
				});
			}
			const row = await this.env.DB.prepare("SELECT json, hash, built_at FROM snapshots WHERE source = ?1")
				.bind(snap[1])
				.first<{ json: string; hash: string; built_at: number }>();
			if (!row) return Response.json({ error: "no snapshot" }, { status: 404 });
			return new Response(row.json, {
				headers: { "content-type": byName.get(snap[1]!)?.snapshotType ?? "application/json; charset=utf-8", etag: `"${row.hash}"`, "x-built-at": new Date(row.built_at * 1000).toISOString() },
			});
		}
		const m = url.pathname.match(/^\/v1\/([a-z-]+)\/([a-z_-]+)$/);
		const s = m ? byName.get(m[1]!) : undefined;
		const tool = s && Object.hasOwn(s.tools, m![2]!) ? s.tools[m![2]!] : undefined;
		if (!tool) return Response.json({ error: "not found", tools: SOURCES.map((s) => `${s.name}: ${Object.keys(s.tools).join(", ")}`) }, { status: 404 });
		try {
			const body = await tool(this.env.DB, Object.fromEntries(url.searchParams), this.env);
			return Response.json(body, { headers: { "cache-control": "public, max-age=300" } });
		} catch (e) {
			if (e instanceof BadInput) return Response.json({ error: e.message }, { status: 400 });
			throw e;
		}
	}

	/** RPC: one tool of one source. */
	call(source: string, tool: string, input: Input = {}) {
		const t = byName.get(source)?.tools[tool];
		if (!t) throw new BadInput(`no tool ${source}.${tool}`);
		return t(this.env.DB, input, this.env);
	}
}
