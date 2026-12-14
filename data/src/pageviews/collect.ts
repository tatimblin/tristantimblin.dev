// The daily GoatCounter run: re-read a trailing window and replace it in D1.
//
// - The window is yesterday back 45 days, or from 2026-07-01 while D1 has no
//   days yet (the backfill for an empty ledger).
// - Rows inside the window come from the fresh read only, so a day can go
//   back down and a page can drop out; older rows stay (the API may not keep
//   them). One batch: the window moves all at once or not at all.
// - A window with no visitors at all, once D1 has counted for a week, is a
//   broken key or beacon and fails the run rather than writing zeros.

import { chunks, type DB } from "../db";
import { addDays } from "@whois/domain/time";
import { daysAgo, read, type Get } from "./goatcounter";

export const REFRESH_DAYS = 45;
export const BACKFILL_FROM = "2026-07-01";

export async function planWindow(db: DB, now: number) {
	const until = daysAgo(1, now);
	const any = await db.prepare("SELECT 1 AS x FROM pageviews_days LIMIT 1").first();
	const since = any ? daysAgo(REFRESH_DAYS, now) : BACKFILL_FROM;
	return { since, until, reason: any ? "nightly" : "backfill" };
}

export async function collect(db: DB, get: Get, code: string, now = Math.floor(Date.now() / 1000)) {
	const { since, until, reason } = await planWindow(db, now);
	const fresh = await read(get, since, until, daysAgo(0, now));

	if (!fresh.days.some((d) => d.visitors > 0)) {
		const first = await db.prepare("SELECT min(date) AS d FROM pageviews_days WHERE visitors > 0").first<{ d: string | null }>();
		if (first?.d && first.d <= addDays(until, -7)) {
			throw new Error(`No visitors at all ${since} → ${until}, though D1 has counted since ${first.d}: a broken key or a beacon that stopped loading.`);
		}
	}

	await db.batch([
		db.prepare("DELETE FROM pageviews_paths WHERE date >= ?1 AND date <= ?2").bind(since, until),
		...chunks(fresh.paths).map((rows) =>
			db
				.prepare(
					`INSERT OR REPLACE INTO pageviews_paths (date, path, visitors)
					 SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]') FROM json_each(?1)`,
				)
				.bind(JSON.stringify(rows.map((r) => [r.date, r.path, r.visitors]))),
		),
		...chunks(fresh.days).map((rows) =>
			db
				.prepare(
					`INSERT OR REPLACE INTO pageviews_days (date, visitors)
					 SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(?1)`,
				)
				.bind(JSON.stringify(rows.map((r) => [r.date, r.visitors]))),
		),
		db
			.prepare("INSERT OR REPLACE INTO pageviews_state (key, value) SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(?1)")
			.bind(JSON.stringify([["updated", until], ["code", code]])),
	]);
	return { since, until, reason, rows: fresh.days.length + fresh.paths.length };
}
