/**
 * Where the AMC scripts read and write: D1 (the default; rows.mjs, over
 * tools/data/d1.mjs) or, with --json, src/data/amc.json and amc-films.json as
 * before. `--json --d1` writes both, reading D1, for the side-by-side period
 * before the site builds from the data Worker's snapshot.
 */
import { D1Error, d1FromEnv } from "../data/d1.mjs";
import { amcFromRows, filmsFromRows, replaceOrders, SELECT_FILMS, SELECT_ORDERS, SELECT_UPDATED, upsertFilms } from "./rows.mjs";

// node:fs loads on first use, not at the top: the data Worker's bundle
// reaches this file (through the scripts' main()) and has no node:fs.
const fs = () => import("node:fs/promises");
const writeFile = async (path, text) => (await fs()).writeFile(path, text, "utf8");

const json = (v) => `${JSON.stringify(v, null, "\t")}\n`;

async function readJson(path, missing) {
	try {
		return JSON.parse(await (await fs()).readFile(path, "utf8"));
	} catch (err) {
		if (err?.code === "ENOENT" && missing !== undefined) return missing;
		throw err;
	}
}

/** The committed files. */
export function jsonStore({ amcPath = new URL("../../src/data/amc.json", import.meta.url), filmsPath = new URL("../../src/data/amc-films.json", import.meta.url) } = {}) {
	return {
		name: "json",
		async readAmc() {
			const prev = await readJson(amcPath, { movies: [] });
			return Array.isArray(prev) ? { updated: null, movies: prev } : { updated: prev.updated ?? null, movies: prev.movies ?? [] };
		},
		writeAmc: ({ updated, movies }) => writeFile(amcPath, json({ updated, movies })),
		readFilms: () => readJson(filmsPath, {}),
		writeFilms: (cache) => writeFile(filmsPath, json(cache)),
	};
}

/** The data D1, through a client with query() and batch() (d1.mjs). */
export function d1Store(d1) {
	return {
		name: "d1",
		async readAmc() {
			const [orders, state] = await d1.batch([
				{ sql: SELECT_ORDERS, params: [] },
				{ sql: SELECT_UPDATED, params: [] },
			]);
			return amcFromRows(orders, state[0]?.value);
		},
		/** The whole history, replaced; `raws` are the CSV rows (private). */
		writeAmc: ({ updated, movies }, raws) => d1.batch(replaceOrders(movies, raws, updated)),
		async readFilms() {
			const rows = await d1.query(SELECT_FILMS);
			// Films are never deleted, so none means the import never ran:
			// carrying on would look every film up again and lose hand edits.
			if (!rows.length) throw new D1Error("amc_films is empty: import the committed files first (data/src/amc/import.ts).");
			return filmsFromRows(rows);
		},
		/** Only `changed` is written: films are added or updated, never deleted. */
		writeFilms: (_cache, changed) => d1.batch(upsertFilms(changed)),
	};
}

/** Where to read from and every store to write to, from the flags. */
export function openStores(argv = process.argv.slice(2), env = process.env) {
	const toJson = argv.includes("--json");
	const toD1 = !toJson || argv.includes("--d1");
	const d1 = toD1 ? d1Store(d1FromEnv(env)) : null;
	const files = toJson ? jsonStore() : null;
	return { read: d1 ?? files, write: [d1, files].filter(Boolean) };
}
