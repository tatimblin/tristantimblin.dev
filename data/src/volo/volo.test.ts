import { readFileSync } from "node:fs";
import { afterEach, describe, expect, mock, setSystemTime, test } from "bun:test";
import type { Statement } from "../db";
import { fakeKV, testDB } from "../db.test-helper";
import { BadInput, type Env } from "../source";
import { tokensOf, type Tokens } from "../tokens";
import { REFRESH_KEY } from "./api";
import { collect, write, type Deps } from "./collect";
import { PULLS } from "../../../tools/data/lib.ts";
import { ENDPOINT, parseSeasons, type Season } from "./lib";
import { snapshot } from "./read";
import { finalPlacement } from "@whois/domain/volo-rules";
import { VoloNext, VoloRecent, VoloSeasons } from "@whois/domain/volo";
import { voloNext, voloRecent, voloSeasons } from "./tools";

// The Worker entry imports cloudflare:workers, which bun doesn't have.
mock.module("cloudflare:workers", () => ({
	WorkerEntrypoint: class {
		ctx: unknown;
		env: unknown;
		constructor(ctx: unknown, env: unknown) {
			this.ctx = ctx;
			this.env = env;
		}
	},
}));
const { run, default: Data } = await import("../index");
const { volo } = await import("./index");

// Wednesday 2026-12-16 13:47 UTC.
const NOW = Date.parse("2026-12-16T13:47:00Z") / 1000;

afterEach(() => setSystemTime());

// ── A fake Volo ───────────────────────────────────────────────────────────

const ME = "team-me";
const team = (_id: string, name: string) => ({ teamByTeam: { _id, name, color_hex: "#123456" } });
const played = { game_teams: [{ _id: "gt" }] };

function game(id: string, start: string, opts: { scores?: [number, number]; winner?: string; week?: number | null; round?: string; forfeitter?: string; opp?: string } = {}) {
	const opp = opts.opp ?? "team-a";
	return {
		gameByGame: {
			_id: id,
			start_time: start,
			is_tournament: !!opts.round,
			winner: opts.winner ?? null,
			forfeitter: opts.forfeitter ?? null,
			weekByWeek: opts.week === null || opts.round ? null : { week_num: opts.week ?? 1 },
			tournament_match: opts.round ? { round: { name: opts.round, order: 2 } } : null,
			teams: [team(ME, "Us"), team(opp, opp === "team-a" ? "Alphas " : "Bravos")],
			scores: opts.scores
				? [
						{ team: ME, score: opts.scores[0], forfeit: false },
						{ team: opp, score: opts.scores[1], forfeit: false },
					]
				: [],
		},
	};
}

function league(id: string, start: string, label: string, sport = "Softball") {
	return {
		_id: id,
		display_name: "Tuesday Night Softball at Secret Park, Mission",
		name: "secret-league",
		status: "completed",
		start_date: start,
		timezone: "America/Los_Angeles",
		deep_link: "https://www.volosports.com/l/secret-park",
		seasonBySeason: { name: label, order: 5000 },
		sportBySport: { name: sport },
		standings: [
			{ team: ME, wins: 2, losses: 1, ties: 0, points_for: 30, points_against: 20, points_differential: 10, teamByTeam: played },
			{ team: "team-a", wins: 3, losses: 0, ties: 0, points_for: 40, points_against: 10, points_differential: 30, teamByTeam: played },
			{ team: "team-b", wins: 0, losses: 3, ties: 0, points_for: 5, points_against: 45, points_differential: -40, teamByTeam: played },
			// A placeholder: never counted.
			{ team: "bye", wins: 0, losses: 0, ties: 0, points_for: 0, points_against: 0, points_differential: 0, teamByTeam: { game_teams: [] } },
		],
		tournaments: [{ winner: [{ _id: ME }], participants: [{ seed: 2, team: { _id: ME } }, { seed: 1, team: { _id: "team-a" } }] }],
	};
}

/** Two seasons (out of order), an event that isn't league play, a forfeit, a
 *  doubleheader, playoff games and fixtures with no result yet. */
function registrants() {
	return [
		{
			leagueByLeague: { ...league("league-2", "2026-10-13T19:00:00+00:00", "Fall 2026"), status: "active" },
			teams: [
				{
					_id: ME,
					name: " Us ",
					color_hex: "#000000",
					game_teams: [
						game("g-24", "2026-12-23T04:00:00+00:00", { week: 6 }),
						game("g-21", "2026-12-02T04:00:00+00:00", { scores: [10, 12], week: 3 }),
						game("g-22", "2026-12-09T04:00:00+00:00", { scores: [7, 7], week: 4, opp: "team-b" }),
						// Played, never scored: no result, not 0–0.
						game("g-23", "2026-12-16T04:00:00+00:00", { week: 5 }),
					],
				},
			],
		},
		{
			leagueByLeague: league("league-1", "2025-04-22T19:00:00+00:00", "Spring 2025"),
			teams: [
				{
					_id: ME,
					name: "Us",
					color_hex: "#ff0000",
					game_teams: [
						game("g-13", "2025-05-20T03:00:00+00:00", { scores: [0, 0], winner: ME, forfeitter: "team-a", week: 3 }),
						// A doubleheader: same kick-off, Volo's order kept.
						game("g-11", "2025-05-06T03:00:00+00:00", { scores: [12, 4], winner: ME }),
						game("g-12", "2025-05-06T03:00:00+00:00", { scores: [3, 9], opp: "team-b" }),
						game("g-15", "2025-06-10T03:00:00+00:00", { scores: [8, 6], winner: ME, round: "Finals" }),
					],
				},
			],
		},
		{ leagueByLeague: league("league-0", "2024-01-01T00:00:00+00:00", "Free Beer", "Event"), teams: [{ _id: ME, name: "Us", game_teams: [game("g-0", "2024-01-02T00:00:00+00:00")] }] },
	];
}

/** Everything that happened, in order, across Volo, KV and D1. */
type Log = string[];

interface Upstream {
	/** webRefresh's answer, or GraphQL errors. */
	refresh?: { data?: unknown; errors?: unknown };
	registrants?: unknown;
	seasonsErrors?: unknown;
	status?: number;
}

/** Volo: rotates refresh-N to refresh-N+1, unless told otherwise. */
function fakeFetch(log: Log, up: Upstream = {}, seen: { url: string; init: RequestInit }[] = []) {
	return async (url: string, init: RequestInit) => {
		seen.push({ url, init });
		if (url !== ENDPOINT) throw new Error(`unexpected ${url}`);
		const { query, variables } = JSON.parse(String(init.body));
		if (query.includes("webRefresh")) {
			log.push(`volo refresh ${variables.t}`);
			const next = `refresh-${Number(String(variables.t).split("-")[1]) + 1}`;
			const body = up.refresh ?? { data: { webRefresh: { _id: "user-1", username: "tristimb", token: "access-x", web_auth_refresh_token: next } } };
			return Response.json(body, { status: up.status ?? 200 });
		}
		log.push("volo seasons");
		if (up.seasonsErrors) return Response.json({ errors: up.seasonsErrors });
		return Response.json({ data: { registrants: up.registrants ?? registrants() } });
	};
}

/** A DB that logs its writes into the same log, and answers run() with
 *  D1's `meta.last_row_id` (index.ts's runs table reads it). */
function loggedDB(log: Log) {
	const db = testDB();
	const batch = db.batch;
	db.batch = async (s) => {
		log.push("d1.batch");
		return batch(s);
	};
	const prepare = db.prepare;
	const d1 = (st: Statement): Statement => ({
		...st,
		bind: (...v) => d1(st.bind(...v)),
		run: async () => {
			log.push("d1.run");
			const r = (await st.run()) as { lastInsertRowid: number };
			return { meta: { last_row_id: Number(r.lastInsertRowid) } };
		},
	});
	db.prepare = (sql) => d1(prepare(sql));
	return db;
}

const deps = (log: Log, kv: Tokens, up?: Upstream, seen?: { url: string; init: RequestInit }[]): Deps => ({ fetch: fakeFetch(log, up, seen), tokens: kv });

const counts = (db: ReturnType<typeof testDB>) =>
	db.sqlite.query("SELECT (SELECT count(*) FROM volo_seasons) AS seasons, (SELECT count(*) FROM volo_games) AS games, (SELECT count(*) FROM volo_state) AS state").get();

/** volo.json's data from the same answer, straight from Volo's rows. */
const expected = (regs = registrants(), updated = new Date(NOW * 1000).toISOString()) => ({
	updated,
	username: "tristimb",
	seasons: parseSeasons(regs).map((p) => p.season),
});

describe("collect", () => {
	test("rotates the token into KV before any D1 write, then writes the seasons", async () => {
		const log: Log = [];
		const kv = fakeKV(REFRESH_KEY, "refresh-1", log);
		const db = loggedDB(log);
		const seen: { url: string; init: RequestInit }[] = [];
		const r = await collect(db, deps(log, kv, undefined, seen), NOW);
		expect(log).toEqual(["volo refresh refresh-1", `kv.put ${REFRESH_KEY}=refresh-2`, "volo seasons", "d1.batch"]);
		expect(kv.store.get(REFRESH_KEY)).toBe("refresh-2");
		expect(r).toEqual({ seasons: 2, games: 8, results: 6, rotated: true });
		// The requests Volo accepts: a browser UA, PLAYER role only with a token.
		const [refreshReq, seasonsReq] = seen;
		expect(refreshReq!.init.headers).toMatchObject({ "user-agent": expect.stringContaining("Mozilla/5.0") });
		expect(refreshReq!.init.headers).not.toHaveProperty("authorization");
		expect(seasonsReq!.init.headers).toMatchObject({ authorization: "Bearer access-x", "x-hasura-role": "PLAYER" });
		expect(JSON.parse(String(seasonsReq!.init.body)).variables).toEqual({ userId: "user-1" });
		// No token in D1.
		const all = JSON.stringify([db.sqlite.query("SELECT * FROM volo_state").all(), db.sqlite.query("SELECT raw FROM volo_seasons").all()]);
		expect(all).not.toMatch(/refresh-\d|access-x/);
	});

	test("the snapshot is volo.json's data for the same answer", async () => {
		const db = testDB();
		await collect(db, deps([], fakeKV(REFRESH_KEY, "refresh-1")), NOW);
		const file = await snapshot(db);
		expect(file).toEqual(expected());
		// Sorted by start date, the event dropped, the doubleheader in Volo's order.
		expect(file.seasons.map((s: { id: string }) => s.id)).toEqual(["league-1", "league-2"]);
		expect(file.seasons[0].games.map((g: { for: number }) => g.for)).toEqual([12, 3, 0, 8]);
		// No result is null, never 0–0; the forfeit's 0–0 is Volo's recorded win.
		const fall = file.seasons[1].games;
		expect(fall.map((g: { result: string | null }) => g.result)).toEqual(["L", "T", null, null]);
		expect(fall[2]).toMatchObject({ result: null, for: null, against: null });
		expect(file.seasons[0].games[2]).toMatchObject({ result: "W", for: 0, against: 0, forfeit: true });
		// Placeholders don't count; no place anywhere.
		expect(file.seasons[0].record).toMatchObject({ rank: 2, teams: 3 });
		expect(JSON.stringify(file)).not.toMatch(/Secret Park|secret-league|deep_link|volosports\.com\/l/);
	});

	test("a second run replaces the tables: same snapshot, new `updated`", async () => {
		const db = testDB();
		const kv = fakeKV(REFRESH_KEY, "refresh-1");
		await collect(db, deps([], kv), NOW);
		await collect(db, deps([], kv), NOW + 86400);
		expect(await snapshot(db)).toEqual(expected(registrants(), new Date((NOW + 86400) * 1000).toISOString()));
		expect(kv.store.get(REFRESH_KEY)).toBe("refresh-3");
	});

	test("run() logs the run, stores the token before the data, and stores the snapshot", async () => {
		const log: Log = [];
		const kv = fakeKV(REFRESH_KEY, "refresh-1", log);
		const db = loggedDB(log);
		const realFetch = globalThis.fetch;
		globalThis.fetch = fakeFetch(log) as typeof fetch;
		try {
			await run({ DB: db, TOKENS: kv } as Env, volo, NOW);
		} finally {
			globalThis.fetch = realFetch;
		}
		// The runs row (bookkeeping) is the only write before the token is stored.
		expect(log).toEqual(["d1.run", "volo refresh refresh-1", `kv.put ${REFRESH_KEY}=refresh-2`, "volo seasons", "d1.batch", "d1.run", "d1.run"]);
		expect(db.sqlite.query("SELECT source, ok, rows FROM runs").all()).toEqual([{ source: "volo", ok: 1, rows: 10 }]);
		expect(db.sqlite.query("SELECT json FROM snapshots WHERE source = 'volo'").get()).toEqual({ json: JSON.stringify(expected()) });
		const res = await new Data({} as never, { DB: db } as Env).fetch(new Request("https://d/v1/snapshot/volo"));
		expect(res.headers.get("content-type")).toBe("application/json; charset=utf-8");
		expect(await res.json()).toEqual(expected());
	});

	test("a KV write that keeps failing aborts the run with nothing written", async () => {
		const log: Log = [];
		const kv = fakeKV(REFRESH_KEY, "refresh-1", log, 3);
		const db = loggedDB(log);
		const err = await collect(db, deps(log, kv), NOW).catch((e) => String(e));
		expect(err).toMatch(/could NOT store the rotated refresh token/);
		expect(err).not.toMatch(/refresh-\d|access-x/);
		expect(log).toEqual(["volo refresh refresh-1", "kv.put failed", "kv.put failed", "kv.put failed"]);
		expect(counts(db)).toEqual({ seasons: 0, games: 0, state: 0 });
	});

	test("one failed KV write is retried", async () => {
		const kv = fakeKV(REFRESH_KEY, "refresh-1", [], 1);
		await collect(testDB(), deps([], kv), NOW);
		expect(kv.store.get(REFRESH_KEY)).toBe("refresh-2");
	});

	test("a rejected refresh token writes nothing and never echoes a token", async () => {
		for (const [up, message] of [
			[{ refresh: { errors: [{ message: "Session not found for refresh-1" }] } }, /Volo rejected the refresh token \(Session not found for \[token\]\)/],
			[{ refresh: { errors: [{ message: "http exception when calling webhook" }] } }, /Volo rejected the refresh token/],
			[{ status: 403 }, /403 from the Volo API \(Cloudflare rejected the client/],
			[{ refresh: { data: { webRefresh: { _id: "u", token: null, web_auth_refresh_token: "refresh-9" } } } }, /without an access token/],
		] as [Upstream, RegExp][]) {
			const log: Log = [];
			const kv = fakeKV(REFRESH_KEY, "refresh-1", log);
			const db = loggedDB(log);
			const err = await collect(db, deps(log, kv, up), NOW).catch((e) => String(e));
			expect(err).toMatch(message);
			expect(err).not.toMatch(/refresh-\d/);
			expect(log).toEqual(["volo refresh refresh-1"]);
			expect(kv.store.get(REFRESH_KEY)).toBe("refresh-1");
		}
	});

	test("an answer with no new refresh token keeps the old one", async () => {
		const log: Log = [];
		const kv = fakeKV(REFRESH_KEY, "refresh-1", log);
		const r = await collect(testDB(), deps(log, kv, { refresh: { data: { webRefresh: { _id: "user-1", username: "tristimb", token: "a", web_auth_refresh_token: "refresh-1" } } } }), NOW);
		expect(log).toEqual(["volo refresh refresh-1", "volo seasons"]);
		expect(r.rotated).toBe(false);
	});

	test("the guards: no registrations, or not one result, fail after the token is stored, with nothing written", async () => {
		const unscored = registrants().map((r) => ({ ...r, teams: r.teams.map((t) => ({ ...t, game_teams: t.game_teams.map((g) => ({ gameByGame: { ...g.gameByGame, scores: [] } })) })) }));
		for (const [up, message] of [
			[{ registrants: [] }, /No registrations came back/],
			[{ registrants: unscored }, /No season has a single recorded result/],
			[{ seasonsErrors: [{ message: "field 'scores' not found in type: 'games'" }] }, /field 'scores' not found/],
		] as [Upstream, RegExp][]) {
			const log: Log = [];
			const kv = fakeKV(REFRESH_KEY, "refresh-1", log);
			const db = loggedDB(log);
			await expect(collect(db, deps(log, kv, up), NOW)).rejects.toThrow(message);
			expect(kv.store.get(REFRESH_KEY)).toBe("refresh-2");
			expect(log).not.toContain("d1.batch");
			expect(counts(db)).toEqual({ seasons: 0, games: 0, state: 0 });
		}
	});

	test("history that shrinks, or a repeated id, is refused", async () => {
		const db = testDB();
		const kv = fakeKV(REFRESH_KEY, "refresh-1");
		await collect(db, deps([], kv), NOW);
		const before = await snapshot(db);
		const oneSeason = registrants().slice(0, 1);
		await expect(collect(db, deps([], kv, { registrants: oneSeason }), NOW + 60)).rejects.toThrow(/History went down \(2 seasons, 6 results → 1, 2\)/);
		const twice = registrants();
		twice.push(twice[0]!);
		await expect(collect(db, deps([], kv, { registrants: twice }), NOW + 60)).rejects.toThrow(/repeated Volo id \(league-2\)/);
		expect(await snapshot(db)).toEqual(before);
	});

	test("checks the binding before spending the token", async () => {
		expect(() => tokensOf({}, "Volo")).toThrow(/TOKENS/);
		expect(() => tokensOf({ TOKENS: "a string" }, "Volo")).toThrow(/TOKENS/);
		await expect(volo.collect({ DB: testDB() } as Env, NOW)).rejects.toThrow(/TOKENS/);
		const log: Log = [];
		await expect(collect(testDB(), deps(log, fakeKV(REFRESH_KEY, null, log)), NOW)).rejects.toThrow(/No volo_refresh_token/);
		expect(log).toEqual([]);
	});
});

describe("the committed file", () => {
	test("its seasons round-trip through the tables and the nightly's transform byte for byte", async () => {
		const committed = readFileSync(new URL("../../../src/2026/data/volo.json", import.meta.url), "utf8");
		const file = JSON.parse(committed) as { updated: string; username: string; seasons: Season[] };
		const db = testDB();
		const parsed = file.seasons.map((season) => ({ season, teamId: "t", games: season.games.map((_, i) => ({ _id: `${season.id}/${i}` })) }));
		await write(db, parsed, () => "{}", [["updated", file.updated], ["username", file.username]]);
		expect(await PULLS.volo!.transform!(JSON.stringify(await snapshot(db)))).toBe(committed);
	});
});

describe("tools", () => {
	// Wednesday morning, before the Tuesday game's (g-23's) result is in.
	const MORNING = { now: Date.parse("2026-12-16T12:00:00Z") / 1000 };

	async function collected() {
		const db = testDB();
		await collect(db, deps([], fakeKV(REFRESH_KEY, "refresh-1")), NOW);
		return db;
	}

	test("seasons: newest first; a season's record is null until a game has a result", async () => {
		const db = await collected();
		const out = await voloSeasons(db);
		expect(out.through).toBe("2026-12-16");
		expect(out.sport).toBe("all");
		// Still running: the finish is the live table position, not final.
		expect(out.seasons[0]).toMatchObject({ name: "Fall 2026", season: "Fall 2026", status: "active", team: "Us", record: { wins: 2, losses: 1, ties: 0 }, finish: { place: 2, of: 3, final: false }, games: 4, decided: 2 });
		// The title: 1st, though the table had it 2nd.
		expect(out.seasons[1]).toMatchObject({ season: "Spring 2025", champion: true, seed: 2, finish: { place: 1, of: 3, final: true }, tableRank: 2, decided: 4 });
		expect(out).toMatchObject({ overall: { wins: 3, losses: 2, ties: 1 }, unscored: 2 });
		db.sqlite.exec("UPDATE volo_games SET result = NULL, points_for = NULL, points_against = NULL WHERE season_id = 'league-2'");
		expect((await voloSeasons(db)).seasons[0]).toMatchObject({ record: null, finish: null, decided: 0, runs: null });
	});

	test("seasons: the finish is where the season ended, after the playoffs: topping the table and losing the Final is 2nd", async () => {
		const regs = registrants();
		const spring = regs[1]!;
		// The table's top (5–0), the bracket's loser.
		spring.leagueByLeague.standings[0] = { ...spring.leagueByLeague.standings[0]!, wins: 5, losses: 0 };
		spring.leagueByLeague.tournaments = [{ winner: [{ _id: "team-a" }], participants: [{ seed: 1, team: { _id: ME } }] }];
		spring.teams[0]!.game_teams[3] = game("g-15", "2025-06-10T03:00:00+00:00", { scores: [6, 8], winner: "team-a", round: "Finals" });
		const db = testDB();
		await collect(db, deps([], fakeKV(REFRESH_KEY, "refresh-1"), { registrants: regs }), NOW);
		const season = (await voloSeasons(db)).seasons[1]!;
		expect(season).toMatchObject({ champion: false, finish: { place: 2, of: 3, final: true }, tableRank: 1 });
		// The tile says the same (src/2026/widgets/volo/volo.ts formatFinish, from the same rule).
		const [parsed] = (await snapshot(db)).seasons.filter((s) => s.seasonLabel === "Spring 2025");
		expect(finalPlacement(parsed!)).toBe(2);
	});

	test("seasons: runs for and against each season, and the running differential game by game", async () => {
		const out = await voloSeasons(await collected());
		const [fall, spring] = out.seasons;
		// 12–4, 3–9, a 0–0 forfeit, 8–6.
		expect(spring!.runs).toEqual({ for: 23, against: 19, diff: 4 });
		expect(spring!.schedule.map((g) => [g.result, g.for, g.against, g.running])).toEqual([
			["W", 12, 4, 8],
			["L", 3, 9, 2],
			["W", 0, 0, 2],
			["W", 8, 6, 4],
		]);
		expect(spring!.schedule[3]).toMatchObject({ date: "2025-06-09", opponent: "Alphas", playoff: true, round: "Finals", score: "8–6" });
		// It runs on across seasons; a game with no result has no runs.
		expect(fall!.runs).toEqual({ for: 17, against: 19, diff: -2 });
		expect(fall!.schedule.map((g) => g.running)).toEqual([2, 2, null, null]);
		expect(fall!.schedule[2]).toMatchObject({ result: null, score: null, for: null, against: null });
		expect(out.overall.runs).toEqual({ for: 40, against: 38, diff: 2 });
	});

	test("sport: one sport's seasons, games and totals; bad input is BadInput", async () => {
		const regs = registrants();
		regs[0]!.leagueByLeague.sportBySport = { name: "Volleyball" };
		const db = testDB();
		await collect(db, deps([], fakeKV(REFRESH_KEY, "refresh-1"), { registrants: regs }), NOW);
		const softball = await voloSeasons(db, { sport: "softball" });
		expect(softball.seasons.map((s) => s.season)).toEqual(["Spring 2025"]);
		expect(softball).toMatchObject({ sport: "softball", overall: { wins: 3, losses: 1, ties: 0, runs: { diff: 4 } }, unscored: 0 });
		expect((await voloSeasons(db, { sport: "volleyball" })).seasons.map((s) => s.season)).toEqual(["Fall 2026"]);
		expect((await voloRecent(db, { sport: "softball", limit: 20 }, MORNING)).games.every((g) => g.sport === "Softball")).toBe(true);
		expect(await voloNext(db, { sport: "softball" }, MORNING)).toMatchObject({ game: null });
		expect(await voloNext(db, { sport: "volleyball" }, MORNING)).toMatchObject({ game: { date: "2026-12-22" } });
		for (const sport of ["Softball", "golf"]) await expect(voloSeasons(db, { sport })).rejects.toBeInstanceOf(BadInput);
	});

	test("seasons: two seasons with one label are told apart, as the tile names them", async () => {
		const regs = registrants();
		regs[0]!.leagueByLeague.seasonBySeason = { name: "Spring 2025", order: 5000 };
		const db = testDB();
		await collect(db, deps([], fakeKV(REFRESH_KEY, "refresh-1"), { registrants: regs }), NOW);
		expect((await voloSeasons(db)).seasons.map((s) => s.name)).toEqual(["Late Spring 2025", "Early Spring 2025"]);
	});

	test("recent: played games newest first; one with no result says null, never 0–0", async () => {
		const db = await collected();
		const { through, games } = await voloRecent(db, { limit: "3" }, MORNING);
		expect(through).toBe("2026-12-16");
		expect(games).toEqual([
			// 04:00 UTC on the 16th is the evening of the 15th in Los Angeles.
			{ date: "2026-12-15", season: "Fall 2026", sport: "Softball", opponent: "Alphas", playoff: false, week: 5, result: null, score: null },
			{ date: "2026-12-08", season: "Fall 2026", sport: "Softball", opponent: "Bravos", playoff: false, week: 4, result: "T", score: "7–7" },
			{ date: "2026-12-01", season: "Fall 2026", sport: "Softball", opponent: "Alphas", playoff: false, week: 3, result: "L", score: "10–12" },
		]);
		expect((await voloRecent(db, {}, MORNING)).games).toHaveLength(5);
		expect((await voloRecent(db, { limit: 99 }, MORNING)).games).toHaveLength(7);
		expect((await voloRecent(db, { limit: 2 }, MORNING)).games.map((g) => g.result)).toEqual([null, "T"]);
		const finals = (await voloRecent(db, { limit: 7 }, MORNING)).games.find((g) => g.round);
		expect(finals).toMatchObject({ round: "Finals", playoff: true, result: "W", score: "8–6" });
		for (const limit of ["0", "-1", "1.5", "lots"]) await expect(voloRecent(db, { limit }, MORNING)).rejects.toBeInstanceOf(BadInput);
	});

	test("next: the next fixture's day and kick-off, then null once the schedule runs out", async () => {
		const db = await collected();
		expect(await voloNext(db, {}, MORNING)).toEqual({
			through: "2026-12-16",
			game: {
				date: "2026-12-22",
				season: "Fall 2026",
				sport: "Softball",
				opponent: "Alphas",
				playoff: false,
				week: 6,
				time: "8:00 PM",
				timezone: "America/Los_Angeles",
			},
		});
		expect(await voloNext(db, {}, { now: Date.parse("2026-12-24T00:00:00Z") / 1000 })).toEqual({ through: "2026-12-16", game: null });
	});

	test("the clock is ctx.now, not the system's", async () => {
		const db = await collected();
		setSystemTime(new Date("2030-01-01T00:00:00Z"));
		expect((await voloNext(db, {}, MORNING)).game).toMatchObject({ date: "2026-12-22" });
		expect((await voloRecent(db, { limit: 1 }, MORNING)).games[0]).toMatchObject({ date: "2026-12-15" });
	});

	test("an empty DB answers with the same keys, through null", async () => {
		const db = await collected();
		const empty = testDB();
		const keys = (o: object) => Object.keys(o).sort();
		const [full, none] = [await voloSeasons(db), await voloSeasons(empty)];
		expect(keys(none)).toEqual(keys(full));
		expect(none).toEqual({ through: null, sport: "all", seasons: [], overall: { wins: 0, losses: 0, ties: 0, runs: { for: 0, against: 0, diff: 0 } }, unscored: 0 });
		expect(await voloRecent(empty, {}, MORNING)).toEqual({ through: null, games: [] });
		expect(await voloNext(empty, {}, MORNING)).toEqual({ through: null, game: null });
	});
});

describe("privacy", () => {
	test("public outputs carry no place, league name, link, id or token", async () => {
		const db = testDB();
		await collect(db, deps([], fakeKV(REFRESH_KEY, "refresh-1")), NOW);
		const out = JSON.stringify([
			await snapshot(db),
			...(await Promise.all(Object.values(volo.tools).map((t) => t(db, {}, { now: Date.parse("2026-12-16T12:00:00Z") / 1000 }, { DB: db })))),
			await voloRecent(db, { limit: 20 }, { now: NOW }),
		]);
		expect(out).toContain("Alphas");
		for (const secret of ["Secret Park", "Mission", "secret-league", "volosports.com", "g-11", "team-a", "user-1", "refresh-", "access-x"]) {
			expect(out).not.toContain(secret);
		}
	});
});

describe("contract", () => {
	// What /ask parses each answer with (worker/src/sources/volo.ts).
	test("every tool's answer parses with its @whois/domain/volo schema, full and empty", async () => {
		const MORNING = { now: Date.parse("2026-12-16T12:00:00Z") / 1000 };
		const full = testDB();
		await collect(full, deps([], fakeKV(REFRESH_KEY, "refresh-1")), NOW);
		for (const db of [full, testDB()])
			for (const sport of ["all", "softball"]) {
				VoloSeasons.parse(await voloSeasons(db, { sport }));
				VoloRecent.parse(await voloRecent(db, { limit: 20, sport }, MORNING));
				VoloNext.parse(await voloNext(db, { sport }, MORNING));
			}
		expect(VoloNext.parse(await voloNext(full, {}, MORNING)).game).not.toBeNull();
	});
});

describe("the Worker", () => {
	test("the tools are reachable by name over GET and RPC", async () => {
		const db = testDB();
		await collect(db, deps([], fakeKV(REFRESH_KEY, "refresh-1")), NOW);
		setSystemTime(new Date("2026-12-16T12:00:00Z"));
		const worker = new Data({} as never, { DB: db } as Env);
		expect(await (await worker.fetch(new Request("https://d/v1/volo/next"))).json()).toMatchObject({ game: { date: "2026-12-22" } });
		expect(await worker.call("volo", "seasons")).toMatchObject({ overall: { wins: 3 } });
		expect(await worker.call("volo", "seasons", { sport: "softball" })).toMatchObject({ sport: "softball" });
		expect(await (await worker.fetch(new Request("https://d/v1/volo/next?sport=volleyball"))).json()).toMatchObject({ game: null });
		expect((await worker.fetch(new Request("https://d/v1/volo/recent?limit=nope"))).status).toBe(400);
	});
});
