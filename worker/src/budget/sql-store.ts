// The ledger's rows in the Durable Object's SQLite (budget/do.ts). Apart
// from the class so a test can run the same SQL on bun:sqlite.
//
//   days(day TEXT PRIMARY KEY, spent_micros INTEGER)    settled spend per UTC day
//   reservations(id TEXT PRIMARY KEY, day TEXT, micros INTEGER, expires_at INTEGER)

import type { Reservation, Store } from "./ledger";

/** The part of `ctx.storage.sql` used here (its rows hold SqlStorageValue). */
export interface Sql {
	exec<T extends Record<string, ArrayBuffer | string | number | null>>(query: string, ...bindings: unknown[]): { toArray(): T[] };
}

export function migrate(sql: Sql) {
	sql.exec("CREATE TABLE IF NOT EXISTS days (day TEXT PRIMARY KEY, spent_micros INTEGER NOT NULL)");
	sql.exec("CREATE TABLE IF NOT EXISTS reservations (id TEXT PRIMARY KEY, day TEXT NOT NULL, micros INTEGER NOT NULL, expires_at INTEGER NOT NULL)");
}

type Row = { id: string; day: string; micros: number; expires_at: number };
const reservation = (r: Row): Reservation => ({ id: r.id, day: r.day, micros: r.micros, expiresAt: r.expires_at });

export function sqlStore(sql: Sql): Store {
	return {
		spent: (day) => sql.exec<{ s: number }>("SELECT spent_micros AS s FROM days WHERE day = ?", day).toArray()[0]?.s ?? 0,
		addSpent: (day, micros) =>
			void sql.exec("INSERT INTO days (day, spent_micros) VALUES (?, ?) ON CONFLICT(day) DO UPDATE SET spent_micros = spent_micros + excluded.spent_micros", day, micros),
		get: (id) => {
			const r = sql.exec<Row>("SELECT id, day, micros, expires_at FROM reservations WHERE id = ?", id).toArray()[0];
			return r ? reservation(r) : null;
		},
		put: (r) => void sql.exec("INSERT INTO reservations (id, day, micros, expires_at) VALUES (?, ?, ?, ?)", r.id, r.day, r.micros, r.expiresAt),
		remove: (id) => void sql.exec("DELETE FROM reservations WHERE id = ?", id),
		all: () => sql.exec<Row>("SELECT id, day, micros, expires_at FROM reservations").toArray().map(reservation),
		prune: (day) => void sql.exec("DELETE FROM days WHERE day < ?", day),
	};
}
