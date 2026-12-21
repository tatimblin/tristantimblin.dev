// A DB over bun:sqlite, with the migrations applied, for tests.

import { Database } from "bun:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { DB, Statement } from "./db";

const MIGRATIONS = join(import.meta.dir, "..", "migrations");

export function testDB(): DB & { sqlite: Database } {
	const sqlite = new Database(":memory:");
	for (const f of readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort()) {
		sqlite.exec(readFileSync(join(MIGRATIONS, f), "utf8"));
	}
	const prepare = (sql: string, values: unknown[] = []): Statement & { exec(): unknown } => ({
		bind: (...v: unknown[]) => prepare(sql, v),
		all: async <T>() => ({ results: sqlite.query(sql).all(...(values as never[])) as T[] }),
		first: async <T>() => (sqlite.query(sql).get(...(values as never[])) as T) ?? null,
		run: async () => sqlite.query(sql).run(...(values as never[])),
		exec: () => sqlite.query(sql).run(...(values as never[])),
	});
	return {
		sqlite,
		prepare: (sql) => prepare(sql),
		batch: async (statements) => sqlite.transaction(() => statements.map((s) => (s as ReturnType<typeof prepare>).exec()))(),
	};
}

/** A TOKENS namespace holding one refresh token under `key` (none if null).
 *  Every put goes in `log` as `kv.put key=value`; the first `failPuts` puts
 *  throw instead. */
export function fakeKV(key: string, token: string | null, log: string[] = [], failPuts = 0) {
	const store = new Map<string, string>(token ? [[key, token]] : []);
	let fails = failPuts;
	return {
		store,
		async get(k: string) {
			return store.get(k) ?? null;
		},
		async put(k: string, v: string) {
			if (fails-- > 0) {
				log.push("kv.put failed");
				throw new Error("KV unavailable");
			}
			log.push(`kv.put ${k}=${v}`);
			store.set(k, v);
		},
	};
}

/** Inserts plain-record rows into `table`, the first row's keys as columns. */
export function seed(db: { sqlite: Database }, table: string, rows: Record<string, unknown>[]) {
	if (!rows.length) return;
	const cols = Object.keys(rows[0]!);
	const insert = db.sqlite.prepare(`INSERT INTO ${table} (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`);
	db.sqlite.transaction(() => {
		for (const r of rows) insert.run(...(cols.map((c) => r[c] ?? null) as never[]));
	})();
}
