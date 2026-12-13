// The snapshot: src/data/bike-stats.csv, byte for byte, from bike_daily. The
// widget (src/widgets/bike-stats) and the /ask Worker's rides tool parse
// this CSV, so it's served as text/csv, not JSON (index.ts).

import type { DB } from "../db";

export const HEADER = "date,rides,distance,duration";

/** A number as the old workflow wrote it: jq's shortest form, which is JS's. */
const num = (n: number) => String(n);

export async function snapshot(db: DB): Promise<string> {
	const { results } = await db
		.prepare("SELECT date, rides, distance, duration FROM bike_daily ORDER BY date")
		.all<{ date: string; rides: number; distance: number; duration: number }>();
	return [HEADER, ...results.map((r) => [r.date, num(r.rides), num(r.distance), num(r.duration)].join(","))].join("\n") + "\n";
}
