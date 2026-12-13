// The scripts' D1 paths, end to end through d1Client against D1's REST API
// faked over bun:sqlite (tools/data/d1.test-helper.ts). Nothing here calls
// Cinemoo, Wikidata, TMDB or Cloudflare.

import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { importSQL } from "../../data/src/amc/import";
import committedAmc from "../../src/data/amc.json";
import committedFilms from "../../src/data/amc-films.json";
import { sqliteD1 } from "../data/d1.test-helper";
import { saveHistory } from "./cinemoo.mjs";
import { enrichStores } from "./enrich.mjs";
import { postersStores } from "./posters.mjs";
import { d1Store, jsonStore, openStores } from "./store.mjs";

/** D1 holding the committed files, as after the one-time import. */
function seeded() {
	const s = sqliteD1();
	s.db.sqlite.exec(importSQL(committedAmc, committedFilms));
	const store = d1Store(s.d1);
	return { ...s, store, stores: { read: store, write: [store] } };
}

const HEADER = ["showLocalDate", "showLocalTime", "movieTitle", "theatreName", "seats", "valueCents", "excluded", "status"];

describe("the D1 store", () => {
	test("reads back exactly the committed files", async () => {
		const { store } = seeded();
		expect(await store.readAmc()).toEqual(committedAmc);
		expect(await store.readFilms()).toEqual(committedFilms);
	});

	test("an empty amc_films (no import yet) is refused, not filled from scratch", async () => {
		const { d1 } = sqliteD1();
		await expect(d1Store(d1).readFilms()).rejects.toThrow("import the committed files first");
	});

	test("a hand opt-out, a hand AMC poster and unknown hand-set keys round-trip", async () => {
		const { store, d1 } = seeded();
		const hand = { odd: { title: "Odd", imdb_id: null, primary_genre: "Other", poster: "https://p/odd.jpg", tmdb_poster: null, note: "fixed by hand", tags: ["x"] } };
		await d1.batch((await import("./rows.mjs")).upsertFilms(hand));
		expect((await store.readFilms()).odd).toEqual(hand.odd);
	});
});

describe("cinemoo.mjs to D1", () => {
	test("replaces the whole history in one batch, keeps the id and poster on file, keeps each CSV row privately", async () => {
		const { stores, db, requests } = seeded();
		db.sqlite.exec("UPDATE amc_orders SET amc_id = '74138', poster = 'https://example/batman.jpg' WHERE name = 'The Batman'");
		const rows = [
			HEADER,
			["2024-01-10", "19:45", "The Batman", "AMC Kabuki 8", "F7", "1899", "false", "ok"],
			["2023-12-25", "", "Your AMC Order Number 781465127 from 12/25/2023", "", "", "", "false", "needs_review"],
			["2030-01-01", "19:00", "Future Film", "AMC Metreon 16", "G1", "0", "false", "ok"],
		];
		const before = requests.length;
		expect(await saveHistory(stores, rows, new Date(2026, 11, 12))).toBe(true);
		expect(requests.length - before).toBe(2); // the read, then one write batch

		const amc = await stores.read.readAmc();
		expect(amc.updated).toBe(new Date(2026, 11, 12).toISOString());
		expect(amc.movies).toEqual([
			{ id: "74138", name: "The Batman", poster: "https://example/batman.jpg", theatre: "AMC Kabuki 8", date: "January 10, 2024", time: "7:45pm", day: "Wednesday", iso: "2024-01-10", start: "2024-01-10T19:45" },
			{ id: null, name: "Future Film", poster: null, theatre: "AMC Metreon 16", date: "January 1, 2030", time: "7:00pm", day: "Tuesday", iso: "2030-01-01", start: "2030-01-01T19:00", upcoming: true },
		]);
		const raw = db.sqlite.query("SELECT raw FROM amc_orders ORDER BY seq").all() as { raw: string }[];
		expect(JSON.parse(raw[0]!.raw)).toMatchObject({ seats: "F7", valueCents: "1899" });
	});

	test("an export with no movies writes nothing", async () => {
		const { stores, store } = seeded();
		expect(await saveHistory(stores, [HEADER], new Date(2026, 11, 12))).toBe(false);
		expect(await store.readAmc()).toEqual(committedAmc);
	});

	test("--json --d1 writes the file too, the same history", async () => {
		const { store } = seeded();
		const dir = mkdtempSync(join(tmpdir(), "amc-"));
		const files = jsonStore({ amcPath: join(dir, "amc.json"), filmsPath: join(dir, "films.json") });
		await saveHistory({ read: store, write: [store, files] }, [HEADER, ["2024-01-10", "19:45", "Ferrari", "AMC Kabuki 8", "F7", "1899", "false", "ok"]], new Date(2026, 11, 12));
		const file = JSON.parse(readFileSync(join(dir, "amc.json"), "utf8"));
		expect(file).toEqual(await store.readAmc());
		expect(JSON.stringify(file)).not.toContain("1899");
	});
});

describe("enrich.mjs and posters.mjs to D1", () => {
	test("only new films are written; a hand edit made in D1 survives; a failed lookup writes nothing", async () => {
		const { stores, store, db, requests } = seeded();
		db.sqlite.exec("UPDATE amc_films SET primary_genre = 'Drama', extra = '{\"note\":\"hand\"}' WHERE key = 'air'");
		await saveHistory(
			stores,
			[HEADER, ["2024-01-10", "19:45", "Air", "AMC Kabuki 8", "", "", "false", "ok"], ["2025-11-26", "19:00", "Zootopia 2", "AMC Kabuki 8", "", "", "false", "ok"], ["2025-11-27", "19:00", "Down Today", "AMC Kabuki 8", "", "", "false", "ok"]],
			new Date(2026, 11, 12),
		);
		const before = requests.length;
		const r = await enrichStores(stores, async (m: { name: string }) => {
			if (m.name === "Zootopia 2") return { imdb_id: "tt26443597", labels: ["animated film"] };
			throw new Error("503");
		});
		expect(r.failed).toHaveLength(1);
		const writes = requests.slice(before).filter((b) => b.some((s) => s.sql.startsWith("INSERT INTO amc_films")));
		expect(writes).toHaveLength(1);
		expect(JSON.parse(writes[0]![0]!.params[0]!).map((f: { key: string }) => f.key)).toEqual(["zootopia-2"]);

		const films = await store.readFilms();
		expect(films.air).toMatchObject({ primary_genre: "Drama", note: "hand" });
		expect(films["zootopia-2"]).toEqual({ title: "Zootopia 2", imdb_id: "tt26443597", primary_genre: "Animation" });
		expect(films["down-today"]).toBeUndefined();
		expect(Object.keys(films)).toHaveLength(Object.keys(committedFilms).length + 1);
	});

	test("posters: a hit fills and clears the miss stamp, a miss stamps, opted-out and fresh misses are skipped", async () => {
		const { stores, store, db } = seeded();
		db.sqlite.exec("UPDATE amc_films SET tmdb_opt_out = 1, tmdb_poster = NULL WHERE key = 'air'");
		const checked = { title: "", imdb_id: null, primary_genre: "Other", tmdb_checked: "2026-12-12" };
		await stores.read.writeFilms({}, { "hit-film": { ...checked, title: "Hit Film" }, "miss-film": { ...checked, title: "Miss Film" } });
		const [hit, miss] = ["hit-film", "miss-film"];
		const asked: string[] = [];
		const get = async (path: string, params?: Record<string, string>) => {
			asked.push(params?.query ?? path);
			if (params?.query === "Hit Film") return { results: [{ id: 42, title: "Hit Film", poster_path: "/hit.jpg", release_date: "2023-05-01" }] };
			return { results: [] };
		};
		// Within a week of the stamp nothing is asked; a week on, each stale film is.
		await postersStores(stores, get, "2026-12-13");
		expect(asked).toEqual([]);
		const r = await postersStores(stores, get, "2026-12-20");
		expect(r.failed).toEqual([]);
		const films = await store.readFilms();
		expect(films[hit]).toMatchObject({ tmdb_id: 42, tmdb_poster: "/hit.jpg" });
		expect(films[hit]!.tmdb_checked).toBeUndefined();
		expect(films[miss]!.tmdb_checked).toBe("2026-12-20");
		expect(films.air!.tmdb_poster).toBeNull();
		expect("tmdb_poster" in films.air!).toBe(true);
	});
});

describe("openStores", () => {
	const env = { CLOUDFLARE_API_TOKEN: "t", CLOUDFLARE_ACCOUNT_ID: "a" };
	test("D1 by default, the files with --json, both with --json --d1 (reading D1)", () => {
		const d1 = openStores([], env);
		expect([d1.read.name, d1.write.map((s) => s.name)]).toEqual(["d1", ["d1"]]);
		const files = openStores(["--json"], {});
		expect([files.read.name, files.write.map((s) => s.name)]).toEqual(["json", ["json"]]);
		const both = openStores(["--json", "--d1"], env);
		expect([both.read.name, both.write.map((s) => s.name)]).toEqual(["d1", ["d1", "json"]]);
	});
	test("D1 without credentials fails before anything is fetched", () => {
		expect(() => openStores([], {})).toThrow("CLOUDFLARE_API_TOKEN");
	});
});
