// A one-time import of the committed ledger (src/2026/data/bike-stats.csv), the
// history from before the Worker. Imported rows never overwrite what a run
// has read: a run is the newer read.
//
// Run once, after `migrations apply`:
//   bun -e 'import { importSQL } from "./data/src/bike/import.ts"; await Bun.write("/tmp/bike.sql", importSQL(await Bun.file("src/2026/data/bike-stats.csv").text()))'
//   cd data && bunx wrangler@4 d1 execute tristantimblin-data --remote --file /tmp/bike.sql
// (--local first to check it.) Re-running it is harmless.

import { chunks } from "../db";
import { HEADER } from "./read";

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The CSV's rows, checked: anything malformed is an error, not skipped. */
export function ledgerRows(csv: string) {
	const lines = csv.split(/\r?\n/).filter((l) => l.trim() !== "");
	if (lines[0]?.trim() !== HEADER) throw new Error(`not the bike ledger: the header isn't "${HEADER}"`);
	return lines.slice(1).map((line) => {
		const [date, rides, distance, duration, ...extra] = line.split(",");
		const r = { date: date ?? "", rides: Number(rides), distance: Number(distance), duration: Number(duration) };
		if (extra.length || !DAY.test(r.date) || !Number.isInteger(r.rides) || !Number.isFinite(r.distance) || !Number.isFinite(r.duration) || !rides || !distance || !duration) {
			throw new Error(`bad row: ${line}`);
		}
		return r;
	});
}

/** The rows as SQL for `wrangler d1 execute --file`, 500 to a statement. */
export function importSQL(csv: string) {
	const rows = ledgerRows(csv);
	return (
		chunks(rows)
			.map(
				(c) =>
					`INSERT INTO bike_daily (date, rides, distance, duration) VALUES\n${c.map((r) => `('${r.date}', ${r.rides}, ${r.distance}, ${r.duration})`).join(",\n")}\nON CONFLICT DO NOTHING;`,
			)
			.join("\n") + "\n"
	);
}
