// D1's AMC rows back into the site's two files (rows.ts does the mapping). Only typed columns are read: an
// order's raw visit (seats, price, ids) never leaves D1.

import type { DB } from "../db";
import { amcFromRows, type FilmRow, filmsFromRows, type OrderRow, SELECT_FILMS, SELECT_ORDERS, SELECT_UPDATED } from "./rows";

/** { amc, films }: amc.json and amc-films.json, exactly as committed. */
export async function snapshot(db: DB) {
	const [orders, films, state] = await Promise.all([
		db.prepare(SELECT_ORDERS).all<Omit<OrderRow, "raw">>(),
		db.prepare(SELECT_FILMS).all<FilmRow>(),
		db.prepare(SELECT_UPDATED).first<{ value: string }>(),
	]);
	return { amc: amcFromRows(orders.results, state?.value), films: filmsFromRows(films.results) };
}
