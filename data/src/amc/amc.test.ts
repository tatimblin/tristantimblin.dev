import { describe, expect, mock, test } from "bun:test";
import committedAmc from "../../../src/data/amc.json";
import committedFilms from "../../../src/data/amc-films.json";
import { testDB } from "../db.test-helper";
import { BadInput } from "../source";
import { fileRows, importSQL } from "./import";
import { snapshot } from "./read";
import { filmCounts, filmShowings, recentFilms } from "./tools";

// 2026-12-12: the committed history is all seen.
const NOW = Date.parse("2026-12-12T14:00:00Z") / 1000;

function imported() {
	const db = testDB();
	db.sqlite.exec(importSQL(committedAmc, committedFilms));
	return db;
}

describe("import and snapshot", () => {
	test("the snapshot is exactly the committed files", async () => {
		expect(await snapshot(imported())).toEqual({ amc: committedAmc, films: committedFilms });
	});

	test("re-running the import is harmless, and never overwrites D1's rows", async () => {
		const db = imported();
		db.sqlite.exec("UPDATE amc_films SET primary_genre = 'Drama' WHERE key = 'air'");
		db.sqlite.exec(importSQL(committedAmc, committedFilms));
		const n = (t: string) => (db.sqlite.query(`SELECT count(*) AS n FROM ${t}`).get() as { n: number }).n;
		expect([n("amc_orders"), n("amc_films")]).toEqual([committedAmc.movies.length, Object.keys(committedFilms).length]);
		expect((await snapshot(db)).films.air!.primary_genre).toBe("Drama");
	});

	test("a malformed file is an error, not skipped", () => {
		expect(() => fileRows({ movies: [{ name: "No date" }] }, {})).toThrow("bad movie");
		expect(() => fileRows({ movies: [] }, { "Bad Key": {} })).toThrow("bad film");
		expect(() => fileRows({}, {})).toThrow("no movies");
	});

	test("the snapshot never carries an order's CSV row", async () => {
		const db = imported();
		db.sqlite.exec(`UPDATE amc_orders SET raw = '{"seats":"SEAT-ZZ9","valueCents":"987654","orderNumber":"ORD-XYZ-555"}'`);
		const json = JSON.stringify(await snapshot(db));
		for (const secret of ["SEAT-ZZ9", "987654", "ORD-XYZ-555", "valueCents"]) expect(json).not.toContain(secret);
	});
});

/** A small history: two films in three showings, and one booked ahead. */
function small() {
	const db = testDB();
	const movies = [
		{ id: "AMCID-77", name: "Ferrari", poster: null, theatre: "AMC Kabuki 8", date: "January 10, 2024", time: "7:45pm", day: "Wednesday", iso: "2024-01-10", start: "2024-01-10T19:45" },
		{ id: null, name: "Dune: Part Two", poster: null, theatre: "AMC Metreon 16", date: "March 1, 2024", time: "7:00pm", day: "Friday", iso: "2024-03-01", start: "2024-03-01T19:00" },
		{ id: null, name: "Dune: Part Two", poster: null, theatre: "AMC Kabuki 8", date: "March 9, 2024", time: "7:00pm", day: "Saturday", iso: "2024-03-09", start: "2024-03-09T19:00" },
		{ id: null, name: "Booked Ahead", poster: null, theatre: "AMC Kabuki 8", date: "January 1, 2027", time: "7:00pm", day: "Friday", iso: "2027-01-01", start: "2027-01-01T19:00", upcoming: true },
	];
	const films = {
		"ferrari-renamed": { title: "Ferrari", imdb_id: "tt3758542", primary_genre: "Biopic", amc_id: "AMCID-77" },
		"dune-part-two": { title: "Dune: Part Two", imdb_id: "tt15239678", primary_genre: "Sci-Fi" },
	};
	db.sqlite.exec(importSQL({ updated: "2026-12-12T13:00:00Z", movies }, films));
	db.sqlite.exec(`UPDATE amc_orders SET raw = '{"seats":"SEAT-ZZ9","valueCents":"987654","orderNumber":"ORD-XYZ-555"}'`);
	return db;
}

describe("tools", () => {
	test("recent: newest seen first, joined by AMC id or name; nothing booked ahead", async () => {
		const r = await recentFilms(small(), { limit: "2" }, NOW);
		expect(r.total).toBe(3);
		expect(r.films.map((f) => [f.name, f.date, f.genre])).toEqual([
			["Dune: Part Two", "2024-03-09", "Sci-Fi"],
			["Dune: Part Two", "2024-03-01", "Sci-Fi"],
		]);
		const all = await recentFilms(small(), {}, NOW);
		expect(all.films.at(-1)).toEqual({ name: "Ferrari", date: "2024-01-10", day: "Wednesday", theatre: "AMC Kabuki 8", genre: "Biopic", imdb: "tt3758542" });
	});

	test("counts by genre, theatre, month and year", async () => {
		const db = small();
		expect((await filmCounts(db, {}, NOW)).counts).toEqual([
			{ key: "Sci-Fi", films: 2 },
			{ key: "Biopic", films: 1 },
		]);
		expect((await filmCounts(db, { by: "theatre" }, NOW)).counts[0]).toEqual({ key: "AMC Kabuki 8", films: 2 });
		expect((await filmCounts(db, { by: "month" }, NOW)).counts).toEqual([
			{ key: "2024-01", films: 1 },
			{ key: "2024-03", films: 2 },
		]);
		expect((await filmCounts(db, { by: "year", year: "2027" }, NOW)).total).toBe(0);
		await expect(filmCounts(db, { by: "price" }, NOW)).rejects.toBeInstanceOf(BadInput);
		await expect(filmCounts(db, { year: "1" }, NOW)).rejects.toBeInstanceOf(BadInput);
	});

	test("film: by name, punctuation aside, or a part of one", async () => {
		const db = small();
		const dune = await filmShowings(db, { name: "dune part two" }, NOW);
		expect(dune).toMatchObject({ found: true, name: "Dune: Part Two", genre: "Sci-Fi", imdb: "tt15239678" });
		expect(dune.found && dune.showings).toHaveLength(2);
		expect(await filmShowings(db, { name: "booked ahead" }, NOW)).toEqual({ name: "booked ahead", found: false });
		await expect(filmShowings(db, { name: "" }, NOW)).rejects.toBeInstanceOf(BadInput);
	});

	test("no tool output carries a price, seat, order number or AMC id", async () => {
		const db = small();
		const outputs = [
			await recentFilms(db, { limit: 25 }, NOW),
			...(await Promise.all(["genre", "theatre", "month", "year"].map((by) => filmCounts(db, { by }, NOW)))),
			await filmShowings(db, { name: "Ferrari" }, NOW),
			await filmShowings(db, { name: "e" }, NOW),
		];
		const json = JSON.stringify(outputs);
		for (const secret of ["SEAT-ZZ9", "987654", "ORD-XYZ-555", "AMCID-77", "Booked Ahead"]) expect(json).not.toContain(secret);
	});
});

describe("GET /v1/snapshot/amc", () => {
	test("a source with no collect is built on request", async () => {
		mock.module("cloudflare:workers", () => ({
			WorkerEntrypoint: class {
				env: unknown;
				constructor(_ctx: unknown, env: unknown) {
					this.env = env;
				}
			},
		}));
		const { default: Data } = await import("../index");
		const worker = new Data({} as never, { DB: imported() } as never);
		const res = await worker.fetch(new Request("https://data/v1/snapshot/amc"));
		expect(res.status).toBe(200);
		expect(res.headers.get("etag")).toMatch(/^"[0-9a-f]{64}"$/);
		expect(await res.json()).toEqual({ amc: committedAmc, films: committedFilms });
	});
});
