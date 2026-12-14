// A one-time import of the committed ledger (src/data/pageviews.json), so no
// day it holds is lost if GoatCounter's API stops reaching that far back.
// Imported rows never overwrite what a run has read: a run is the newer read.
//
// Run once, after `migrations apply`:
//   bun -e 'import l from "./src/data/pageviews.json"; import { importSQL } from "./data/src/pageviews/import.ts"; await Bun.write("/tmp/pageviews.sql", importSQL(l))'
//   cd data && bunx wrangler@4 d1 execute tristantimblin-data --remote --file /tmp/pageviews.sql
// (--local first to check it.) Re-running it is harmless.

import { chunks } from "../db";
import type { Day, PathDay } from "@whois/domain/pageviews";

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The ledger's rows, checked: anything malformed is an error, not skipped. */
export function ledgerRows(ledger: unknown) {
	const l = (ledger ?? {}) as { updated?: unknown; code?: unknown; days?: unknown; pathDays?: unknown };
	if (!Array.isArray(l.days) || !Array.isArray(l.pathDays)) throw new Error("not a pageviews ledger: no days or pathDays");
	const ok = (r: { date?: unknown; visitors?: unknown }) => typeof r?.date === "string" && DAY.test(r.date) && Number.isInteger(r.visitors) && (r.visitors as number) >= 0;
	const days = l.days.map((r) => {
		if (!ok(r)) throw new Error(`bad day: ${JSON.stringify(r)}`);
		return { date: r.date, visitors: r.visitors } as Day;
	});
	const pathDays = l.pathDays.map((r) => {
		if (!ok(r) || typeof r.path !== "string" || !r.path.startsWith("/")) throw new Error(`bad path day: ${JSON.stringify(r)}`);
		return { date: r.date, path: r.path, visitors: r.visitors } as PathDay;
	});
	return {
		days,
		pathDays,
		state: [
			...(typeof l.updated === "string" && DAY.test(l.updated) ? [["updated", l.updated]] : []),
			...(typeof l.code === "string" ? [["code", l.code]] : []),
		] as [string, string][],
	};
}

const lit = (v: string | number) => (typeof v === "number" ? String(v) : `'${v.replaceAll("'", "''")}'`);

/** The rows as SQL for `wrangler d1 execute --file`, 500 to a statement. */
export function importSQL(ledger: unknown) {
	const { days, pathDays, state } = ledgerRows(ledger);
	const insert = (table: string, cols: string, rows: (string | number)[][]) =>
		chunks(rows).map((c) => `INSERT INTO ${table} (${cols}) VALUES\n${c.map((r) => `(${r.map(lit).join(", ")})`).join(",\n")}\nON CONFLICT DO NOTHING;`);
	return [
		...insert("pageviews_days", "date, visitors", days.map((r) => [r.date, r.visitors])),
		...insert("pageviews_paths", "date, path, visitors", pathDays.map((r) => [r.date, r.path, r.visitors])),
		...insert("pageviews_state", "key, value", state),
	].join("\n") + "\n";
}
