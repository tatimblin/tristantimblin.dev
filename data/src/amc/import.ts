// A one-time import of the committed src/data/amc.json and amc-films.json,
// so D1 starts where the files are. Imported rows never overwrite D1's: a
// run (or a hand edit there) is the newer.
//
// Run once, after `migrations apply`:
//   bun -e 'import a from "./src/data/amc.json"; import f from "./src/data/amc-films.json"; import { importSQL } from "./data/src/amc/import.ts"; await Bun.write("/tmp/amc.sql", importSQL(a, f))'
//   cd data && bunx wrangler@4 d1 execute tristantimblin-data --remote --file /tmp/amc.sql
// (--local first to check it.) Re-running it is harmless.

import { filmRow, orderRow } from "../../../tools/amc/rows.mjs";
import { chunks } from "../db";

const lit = (v: unknown) => (v === null || v === undefined ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replaceAll("'", "''")}'`);

/** The files' rows, checked: a malformed movie or film is an error, not skipped. */
export function fileRows(amc: unknown, films: unknown) {
	const a = (amc ?? {}) as { updated?: unknown; movies?: unknown };
	if (!Array.isArray(a.movies)) throw new Error("not amc.json: no movies");
	const orders = a.movies.map((m, i) => {
		if (typeof m?.name !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(m?.iso) || typeof m?.date !== "string" || typeof m?.day !== "string") {
			throw new Error(`bad movie: ${JSON.stringify(m)}`);
		}
		return orderRow(m, i);
	});
	if (!films || typeof films !== "object" || Array.isArray(films)) throw new Error("not amc-films.json: not an object");
	const filmRows = Object.entries(films).map(([key, e]) => {
		if (!/^[a-z0-9-]+$/.test(key) || !e || typeof e !== "object") throw new Error(`bad film: ${key}`);
		return filmRow(key, e);
	});
	return { orders, films: filmRows, updated: typeof a.updated === "string" ? a.updated : null };
}

/** The rows as SQL for `wrangler d1 execute --file`, 100 to a statement. */
export function importSQL(amc: unknown, films: unknown) {
	const r = fileRows(amc, films);
	const insert = (table: string, rows: Record<string, unknown>[]) => {
		if (!rows.length) return [];
		const cols = Object.keys(rows[0]!);
		return chunks(rows, 100).map(
			(c) => `INSERT INTO ${table} (${cols.join(", ")}) VALUES\n${c.map((row) => `(${cols.map((k) => lit(row[k])).join(", ")})`).join(",\n")}\nON CONFLICT DO NOTHING;`,
		);
	};
	return (
		[
			...insert("amc_orders", r.orders),
			...insert("amc_films", r.films),
			...(r.updated ? insert("amc_state", [{ key: "updated", value: r.updated }]) : []),
		].join("\n") + "\n"
	);
}
