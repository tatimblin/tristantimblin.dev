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
