// The daily Bay Wheels run: one refresh grant, one stats query, one row.
//
// - The rotated refresh token is in KV before any of this run's data is
//   written (lyft.ts); a failed KV write fails the run with nothing written.
// - The row is the day's (UTC, as the old workflow's `date +%F`), and a
//   re-run that day replaces it.
// - Lifetime totals don't go down: a read below the last day's is another
//   account or a broken answer, and fails rather than writing.

import type { DB } from "../db";
import type { Tokens } from "../tokens";
import { DEGRADED_SECONDS, grant, memberStats, type Fetch } from "./lyft";

export interface Deps {
	fetch: Fetch;
	tokens: Tokens;
	/** LYFT_CLIENT_BASIC: the app's client credential, the Basic header's value. */
	basic: string;
	/** LYFT_DEVICE_HEADERS, parsed. */
	headers: Record<string, string>;
}

export const dayOf = (now: number) => new Date(now * 1000).toISOString().slice(0, 10);

export async function collect(db: DB, deps: Deps, now = Math.floor(Date.now() / 1000)) {
	const g = await grant(deps.fetch, deps.tokens, { basic: deps.basic, headers: deps.headers });
	const degraded = g.expiresIn !== null && g.expiresIn < DEGRADED_SECONDS;
	if (degraded) console.warn(JSON.stringify({ event: "bike_degraded_grant", expires_in: g.expiresIn, device_headers: Object.keys(deps.headers).length }));
	const t = await memberStats(deps.fetch, g.accessToken);
	const date = dayOf(now);

	const before = await db
		.prepare("SELECT date, rides, distance FROM bike_daily WHERE date < ?1 ORDER BY date DESC LIMIT 1")
		.bind(date)
		.first<{ date: string; rides: number; distance: number }>();
	if (before && (t.rides < before.rides || t.distance < before.distance)) {
		throw new Error(`Lifetime totals went down since ${before.date} (${before.rides} rides, ${before.distance} mi → ${t.rides}, ${t.distance}): not writing.`);
	}

	const state: [string, string][] = [["updated", date]];
	if (g.rotated) state.push(["rotated_at", String(now)]);
	if (g.expiresIn !== null) state.push(["expires_in", String(g.expiresIn)]);
	await db.batch([
		db
			.prepare(
				`INSERT INTO bike_daily (date, rides, distance, duration) VALUES (?1, ?2, ?3, ?4)
				 ON CONFLICT (date) DO UPDATE SET rides = excluded.rides, distance = excluded.distance, duration = excluded.duration`,
			)
			.bind(date, t.rides, t.distance, t.duration),
		db
			.prepare("INSERT OR REPLACE INTO bike_state (key, value) SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(?1)")
			.bind(JSON.stringify(state)),
	]);
	return { date, ...t, rotated: g.rotated, degraded };
}
