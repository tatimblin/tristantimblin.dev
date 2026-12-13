import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { Ledger } from "./ledger";
import { migrate, sqlStore, type Sql } from "./sql-store";

/** bun:sqlite in the shape of a Durable Object's `ctx.storage.sql`. */
const doSql = (db: Database): Sql => ({
	// Run at once, as the Durable Object's exec does; the rows read after.
	exec: <T,>(q: string, ...b: unknown[]) => {
		const rows = db.query(q).all(...(b as never[])) as T[];
		return { toArray: () => rows };
	},
});

test("the Durable Object's SQL keeps the ledger as the memory store does", () => {
	const sql = doSql(new Database(":memory:"));
	migrate(sql);
	migrate(sql); // idempotent
	let now = Date.UTC(2026, 11, 12, 12);
	const ledger = new Ledger(sqlStore(sql), 1_000_000, () => now);
	expect(ledger.reserve("a", 200_000)).toEqual({ ok: true, id: "a", remainingMicros: 800_000 });
	expect(ledger.reserve("a", 200_000).remainingMicros).toBe(800_000);
	ledger.reserve("b", 200_000);
	expect(ledger.settle("a", 1_500)).toEqual({ settled: true, remainingMicros: 798_500 });
	expect(ledger.settle("a", 1_500).settled).toBe(false);
	ledger.settle("b", 2_500);
	expect(ledger.status()).toEqual({ day: "2026-12-12", capMicros: 1_000_000, spentMicros: 4_000, reservedMicros: 0, remainingMicros: 996_000 });
	ledger.reserve("lost", 200_000);
	now += 10 * 60_000;
	expect(ledger.status().spentMicros).toBe(204_000);
	now = Date.UTC(2026, 11, 13, 0, 0, 1);
	expect(ledger.status()).toMatchObject({ day: "2026-12-13", spentMicros: 0 });
});
