// D1's AMC rows back into the site's two files (tools/amc/rows.mjs does the
// mapping, for the homelab scripts too). Only typed columns are read: an
// order's raw CSV row (seats, price) never leaves D1.

import { amcFromRows, filmsFromRows, SELECT_FILMS, SELECT_ORDERS, SELECT_UPDATED } from "../../../tools/amc/rows.mjs";
import type { DB } from "../db";

/** { amc, films }: amc.json and amc-films.json, exactly as committed. */
export async function snapshot(db: DB) {
	const [orders, films, state] = await Promise.all([
		db.prepare(SELECT_ORDERS).all(),
		db.prepare(SELECT_FILMS).all(),
		db.prepare(SELECT_UPDATED).first<{ value: string }>(),
	]);
	return { amc: amcFromRows(orders.results, state?.value), films: filmsFromRows(films.results) };
}
