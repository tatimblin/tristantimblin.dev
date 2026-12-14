import { describe, expect, mock, test } from "bun:test";
import { BikeMonths } from "@whois/domain/bike";
import { readFileSync } from "node:fs";
import type { Statement } from "../db";
import { fakeKV, testDB } from "../db.test-helper";
import { BadInput, type Env } from "../source";
import { collect, type Deps } from "./collect";
import { importSQL } from "./import";
import { tokensOf, type Tokens } from "../tokens";
import { deviceHeaders, GQL_URL, REFRESH_KEY, TOKEN_URL } from "./api";
import { snapshot } from "./read";
import { bikeLongest, bikeMonths, bikeTotals } from "./tools";

// The Worker entry imports cloudflare:workers, which bun doesn't have.
mock.module("cloudflare:workers", () => ({
	WorkerEntrypoint: class {
		env: unknown;
		constructor(_ctx: unknown, env: unknown) {
			this.env = env;
		}
	},
}));
const { run, default: Data } = await import("../index");
const { bike } = await import("./index");

const CSV = readFileSync(new URL("../../../src/data/bike-stats.csv", import.meta.url), "utf8");
// 2026-12-14 13:47 UTC.
const NOW = Date.parse("2026-12-14T13:47:00Z") / 1000;

/** Everything that happened, in order, across Lyft, Bay Wheels, KV and D1. */
type Log = string[];

interface Upstream {
	/** The token endpoint's answer. */
	grant?: { status?: number; body: unknown };
	/** The member stats Bay Wheels answers with. */
	stats?: unknown;
	gqlStatus?: number;
}

/** Lyft and Bay Wheels: rotates refresh-N to refresh-N+1, unless told otherwise. */
function fakeFetch(log: Log, up: Upstream = {}, seen: { url: string; init: RequestInit }[] = []) {
	return async (url: string, init: RequestInit) => {
		seen.push({ url, init });
		if (url === TOKEN_URL) {
			const sent = new URLSearchParams(String(init.body)).get("refresh_token")!;
			log.push(`lyft grant ${sent}`);
			const next = `refresh-${Number(sent.split("-")[1]) + 1}`;
			const g = up.grant ?? { body: { access_token: "access-x", refresh_token: next, expires_in: 86400 } };
			return new Response(typeof g.body === "string" ? g.body : JSON.stringify(g.body), { status: g.status ?? 200 });
		}
		if (url === GQL_URL) {
			log.push("baywheels stats");
			return Response.json(
				{ data: { member: { stats: up.stats ?? { numberOfRides: 1140, totalTime: 625000, totalDistance: { value: 1740.25 } } } } },
				{ status: up.gqlStatus ?? 200 },
			);
		}
		throw new Error(`unexpected ${url}`);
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

const deps = (log: Log, kv: Tokens, up?: Upstream, seen?: { url: string; init: RequestInit }[]): Deps => ({
	fetch: fakeFetch(log, up, seen),
	tokens: kv,
	basic: "client-basic",
	headers: { "x-device": "phone" },
});

const daily = (db: ReturnType<typeof testDB>) => db.sqlite.query("SELECT * FROM bike_daily ORDER BY date").all();

describe("collect", () => {
	test("rotates the token into KV before any D1 write, then writes the day", async () => {
		const log: Log = [];
		const kv = fakeKV(REFRESH_KEY, "refresh-1", log);
		const db = loggedDB(log);
		const seen: { url: string; init: RequestInit }[] = [];
		const r = await collect(db, deps(log, kv, undefined, seen), NOW);
		expect(log).toEqual(["lyft grant refresh-1", `kv.put ${REFRESH_KEY}=refresh-2`, "baywheels stats", "d1.batch"]);
		expect(kv.store.get(REFRESH_KEY)).toBe("refresh-2");
		expect(r).toMatchObject({ date: "2026-12-14", rides: 1140, rotated: true, degraded: false });
		expect(daily(db)).toEqual([{ date: "2026-12-14", rides: 1140, distance: 1740.25, duration: 625000 }]);
		// The grant and the query as the old action sent them.
		const [tokenReq, gqlReq] = seen;
		expect(tokenReq!.init.headers).toMatchObject({ authorization: "Basic client-basic", "content-type": "application/x-www-form-urlencoded", "x-device": "phone" });
		expect(Object.fromEntries(new URLSearchParams(String(tokenReq!.init.body)))).toEqual({ grant_type: "refresh_token", refresh_token: "refresh-1" });
		expect(gqlReq!.init.headers).toMatchObject({ authorization: "Bearer access-x", origin: "https://account.baywheels.com" });
		expect(JSON.parse(String(gqlReq!.init.body)).query).toContain("totalDistance { value }");
		// No token in D1.
		expect(JSON.stringify(db.sqlite.query("SELECT * FROM bike_state").all())).not.toContain("refresh-");
	});

	test("run() logs the run, and the token is still stored before the data", async () => {
		const log: Log = [];
		const kv = fakeKV(REFRESH_KEY, "refresh-1", log);
		const db = loggedDB(log);
		const realFetch = globalThis.fetch;
		globalThis.fetch = fakeFetch(log) as typeof fetch;
		try {
			const env: Env = { DB: db, TOKENS: kv, LYFT_CLIENT_BASIC: "client-basic", LYFT_DEVICE_HEADERS: '{"x-device":"phone"}' };
			await run(env, bike, NOW);
		} finally {
			globalThis.fetch = realFetch;
		}
		// The runs row (bookkeeping) is the only write before the token is stored.
		expect(log).toEqual(["d1.run", "lyft grant refresh-1", `kv.put ${REFRESH_KEY}=refresh-2`, "baywheels stats", "d1.batch", "d1.run", "d1.run"]);
		expect(db.sqlite.query("SELECT source, ok, rows FROM runs").all()).toEqual([{ source: "bike", ok: 1, rows: 1 }]);
		expect(db.sqlite.query("SELECT json FROM snapshots WHERE source = 'bike'").get()).toEqual({
			json: "date,rides,distance,duration\n2026-12-14,1140,1740.25,625000\n",
		});
	});

	test("a KV write that keeps failing aborts the run with nothing written", async () => {
		const log: Log = [];
		const kv = fakeKV(REFRESH_KEY, "refresh-1", log, 3);
		const db = loggedDB(log);
		await expect(collect(db, deps(log, kv), NOW)).rejects.toThrow(/could NOT store the rotated refresh token/);
		expect(log).toEqual(["lyft grant refresh-1", "kv.put failed", "kv.put failed", "kv.put failed"]);
		expect(daily(db)).toEqual([]);
		expect(db.sqlite.query("SELECT * FROM bike_state").all()).toEqual([]);
		// And the message never carries a token.
		await collect(db, deps([], fakeKV(REFRESH_KEY, "refresh-1", [], 3)), NOW).catch((e) => expect(String(e)).not.toMatch(/refresh-\d/));
	});

	test("one failed KV write is retried", async () => {
		const log: Log = [];
		const kv = fakeKV(REFRESH_KEY, "refresh-1", log, 1);
		await collect(testDB(), deps(log, kv), NOW);
		expect(kv.store.get(REFRESH_KEY)).toBe("refresh-2");
	});

	test("a refused grant, or one that isn't JSON, writes nothing and never echoes the body", async () => {
		for (const grant of [
			{ status: 400, body: { error: "invalid_grant", refresh_token: "leaked-1" } },
			{ status: 502, body: "<html>refresh-9</html>" },
		]) {
			const log: Log = [];
			const kv = fakeKV(REFRESH_KEY, "refresh-1", log);
			const db = loggedDB(log);
			const err = await collect(db, deps(log, kv, { grant }), NOW).catch((e) => String(e));
			expect(err).toMatch(/Refresh grant failed \(400, error: invalid_grant\)|answered 502/);
			expect(err).not.toMatch(/leaked|refresh-9/);
			expect(log).toEqual(["lyft grant refresh-1"]);
			expect(kv.store.get(REFRESH_KEY)).toBe("refresh-1");
		}
	});

	test("a grant with no new refresh token keeps the old one", async () => {
		const log: Log = [];
		const kv = fakeKV(REFRESH_KEY, "refresh-1", log);
		const r = await collect(testDB(), deps(log, kv, { grant: { body: { access_token: "a", expires_in: 300 } } }), NOW);
		expect(log).toEqual(["lyft grant refresh-1", "baywheels stats"]);
		expect(r).toMatchObject({ rotated: false, degraded: true });
	});

	test("broken stats fail after the token is stored, with no row", async () => {
		for (const up of [{ stats: { numberOfRides: null, totalTime: 1, totalDistance: { value: 1 } } }, { gqlStatus: 401 }]) {
			const log: Log = [];
			const kv = fakeKV(REFRESH_KEY, "refresh-1", log);
			const db = loggedDB(log);
			await expect(collect(db, deps(log, kv, up), NOW)).rejects.toThrow(/no usable totals|answered 401/);
			expect(kv.store.get(REFRESH_KEY)).toBe("refresh-2");
			expect(daily(db)).toEqual([]);
		}
	});

	test("the day's row is upserted, and totals that go down are refused", async () => {
		const db = testDB();
		const kv = fakeKV(REFRESH_KEY, "refresh-1");
		await collect(db, deps([], kv), NOW);
		await collect(db, deps([], kv, { stats: { numberOfRides: 1141, totalTime: 625500, totalDistance: { value: 1742 } } }), NOW + 3600);
		expect(daily(db)).toEqual([{ date: "2026-12-14", rides: 1141, distance: 1742, duration: 625500 }]);
		const tomorrow = NOW + 86400;
		await expect(collect(db, deps([], kv, { stats: { numberOfRides: 3, totalTime: 1, totalDistance: { value: 2 } } }), tomorrow)).rejects.toThrow(/went down/);
		expect(daily(db)).toHaveLength(1);
	});

	test("checks the bindings before spending the token", async () => {
		expect(() => tokensOf({}, "Lyft")).toThrow(/TOKENS/);
		expect(() => tokensOf({ TOKENS: "a string" }, "Lyft")).toThrow(/TOKENS/);
		expect(() => deviceHeaders("{nope")).toThrow(/not JSON/);
		expect(() => deviceHeaders("[1]")).toThrow(/not a JSON object/);
		expect(deviceHeaders(undefined)).toEqual({});
		expect(deviceHeaders('{"x-a":1}')).toEqual({ "x-a": "1" });
		const log: Log = [];
		const kv = fakeKV(REFRESH_KEY, "refresh-1", log);
		const env = { DB: testDB(), TOKENS: kv } as Env;
		await expect(bike.collect!(env, NOW)).rejects.toThrow(/LYFT_CLIENT_BASIC/);
		await expect(bike.collect!({ ...env, LYFT_CLIENT_BASIC: "b", LYFT_DEVICE_HEADERS: "{nope" }, NOW)).rejects.toThrow(/not JSON/);
		await expect(bike.collect!({ DB: testDB(), LYFT_CLIENT_BASIC: "b" } as Env, NOW)).rejects.toThrow(/TOKENS/);
		await expect(collect(testDB(), deps(log, fakeKV(REFRESH_KEY, null, log)), NOW)).rejects.toThrow(/No lyft_refresh_token/);
		expect(log).toEqual([]);
	});
});

describe("import and snapshot", () => {
	test("the committed CSV round-trips byte for byte, and re-importing changes nothing", async () => {
		const db = testDB();
		db.sqlite.exec(importSQL(CSV));
		expect(await snapshot(db)).toBe(CSV);
		db.sqlite.exec(importSQL(CSV));
		expect(await snapshot(db)).toBe(CSV);
	});

	test("never overwrites what a run read; a run after the import appends", async () => {
		const db = testDB();
		await collect(db, deps([], fakeKV(REFRESH_KEY, "refresh-1")), NOW);
		db.sqlite.exec(importSQL("date,rides,distance,duration\n2026-12-14,1,2,3\n2026-12-13,1135,1731.803851599,623219\n"));
		expect(await snapshot(db)).toBe("date,rides,distance,duration\n2026-12-13,1135,1731.803851599,623219\n2026-12-14,1140,1740.25,625000\n");
	});

	test("refuses a malformed CSV", () => {
		expect(() => importSQL("day,rides\n")).toThrow(/not the bike ledger/);
		expect(() => importSQL("date,rides,distance,duration\n2026-12-01,null,1,2\n")).toThrow(/bad row/);
		expect(() => importSQL("date,rides,distance,duration\n2026-12-01,1,1,2,9\n")).toThrow(/bad row/);
		expect(() => importSQL("date,rides,distance,duration\n2026-12-01,1,,2\n")).toThrow(/bad row/);
	});

	test("the snapshot route serves it as text/csv; JSON snapshots stay JSON", async () => {
		const db = testDB();
		db.sqlite.exec(importSQL(CSV));
		db.sqlite.query("INSERT INTO snapshots (source, json, hash, built_at) VALUES ('bike', ?1, 'h', 0), ('hevy', '{}', 'h2', 0)").run(await snapshot(db));
		const worker = new Data({} as never, { DB: db } as Env);
		const csv = await worker.fetch(new Request("https://d/v1/snapshot/bike"));
		expect(csv.headers.get("content-type")).toBe("text/csv; charset=utf-8");
		expect(await csv.text()).toBe(CSV);
		expect((await worker.fetch(new Request("https://d/v1/snapshot/hevy"))).headers.get("content-type")).toBe("application/json; charset=utf-8");
	});
});

describe("tools", () => {
	async function imported() {
		const db = testDB();
		db.sqlite.exec(importSQL(CSV));
		return db;
	}

	test("totals: the latest day's lifetime figures", async () => {
		expect(await bikeTotals(testDB())).toEqual({ through: null, rides: 0, miles: 0, hours: 0, mph: 0, logSince: null, sinceLog: { rides: 0, miles: 0 } });
		// The log's first and latest rows as of 2026-12-13, frozen: the nightly
		// moves the committed file's.
		const db = testDB();
		db.sqlite.exec(importSQL("date,rides,distance,duration\n2025-11-22,701,937.6283337570001,396842\n2026-12-13,1135,1731.803851599,623219\n"));
		expect(await bikeTotals(db)).toEqual({
			through: "2026-12-13",
			rides: 1135,
			miles: 1731.8,
			hours: 173.1,
			mph: 10,
			logSince: "2025-11-22",
			sinceLog: { rides: 434, miles: 794.2 },
		});
		// The committed log: its first and latest rows.
		const rows = CSV.trim().split("\n").slice(1);
		const [first, last] = [rows[0]!.split(","), rows.at(-1)!.split(",")];
		expect(await bikeTotals(await imported())).toMatchObject({ through: last[0], rides: Number(last[1]), logSince: first[0] });
	});

	test("months: the month's last row less the one before, flagged where the log doesn't cover it", async () => {
		const db = testDB();
		db.sqlite.exec(
			importSQL(
				"date,rides,distance,duration\n2026-09-15,10,100,36000\n2026-09-30,12,110,39600\n2026-10-31,20,150,50400\n2026-11-28,25,170,54000\n2026-12-13,27,180,57600\n",
			),
		);
		expect(await bikeMonths(db, { months: "5" })).toEqual({
			months: 5,
			through: "2026-12-13",
			series: [
				{ month: "2026-08", known: false },
				{ month: "2026-09", known: true, rides: 2, miles: 10, hours: 1, from: "2026-09-15", exact: false },
				{ month: "2026-10", known: true, rides: 8, miles: 40, hours: 3, exact: true },
				// No row Nov 29–30, and the totals moved by Dec 13: those days went to December.
				{ month: "2026-11", known: true, rides: 5, miles: 20, hours: 1, to: "2026-11-28", exact: false },
				{ month: "2026-12", known: true, rides: 2, miles: 10, hours: 1, from: "2026-11-29", to: "2026-12-13", exact: false },
			],
		});
		// A gap the totals didn't move across is days off: the edges stay, and
		// the month the log is still in is exact so far.
		const still = testDB();
		still.sqlite.exec(importSQL("date,rides,distance,duration\n2026-09-01,1,10,0\n2026-09-28,3,14,0\n2026-10-03,3,14,0\n2026-10-30,5,20,0\n2026-11-02,5,20,0\n2026-11-10,6,21,0\n"));
		expect((await bikeMonths(still, { months: 3 })).series).toEqual([
			{ month: "2026-09", known: true, rides: 2, miles: 4, hours: 0, from: "2026-09-01", exact: false },
			{ month: "2026-10", known: true, rides: 2, miles: 6, hours: 0, exact: true },
			{ month: "2026-11", known: true, rides: 1, miles: 1, hours: 0, to: "2026-11-10", exact: true },
		]);
		expect((await bikeMonths(db, {})).series).toHaveLength(12);
		expect((await bikeMonths(db, { months: 99 })).series).toHaveLength(36);
		expect(await bikeMonths(testDB(), {})).toEqual({ months: 12, through: null, series: [] });
		for (const months of ["0", "-1", "1.5", "lots"]) await expect(bikeMonths(db, { months })).rejects.toBeInstanceOf(BadInput);
	});

	test("longest: not available yet, then a day and a length, never a station or a time", async () => {
		const db = await imported();
		expect(await bikeLongest(db)).toEqual({ available: false, date: null, miles: null, minutes: null, bikeType: null, note: expect.stringMatching(/^Not available yet/) });
		const raw = JSON.stringify({ startStation: "Home St & 1st", endStation: "Office Ave", lat: 37.77 });
		db.sqlite
			.query("INSERT INTO bike_rides (id, started_at, ended_at, duration, distance, bike_type, cost_cents, raw) VALUES ('a', ?1, ?2, 2700, 9.44, 'ebike', 350, ?3), ('b', ?1, ?2, 600, 2, 'classic', 0, ?3)")
			.run(Date.parse("2026-12-01T02:30:00Z") / 1000, Date.parse("2026-12-01T03:15:00Z") / 1000, raw);
		// 02:30 UTC on the 1st is the evening of Nov 30 in San Francisco.
		expect(await bikeLongest(db)).toEqual({ available: true, date: "2026-11-30", miles: 9.4, minutes: 45, bikeType: "ebike", note: null });
	});

	test("public outputs carry no ride's stations, times or cost", async () => {
		const db = await imported();
		db.sqlite
			.query("INSERT INTO bike_rides (id, started_at, duration, distance, cost_cents, raw) VALUES ('ride-77', 1764556200, 2700, 9.44, 98765, ?1)")
			.run(JSON.stringify({ startStation: "Home St & 1st", endStation: "Office Ave", lat: 37.7749 }));
		const out = JSON.stringify([
			await snapshot(db),
			await bikeTotals(db),
			await bikeMonths(db, { months: 36 }),
			await bikeLongest(db),
			...(await Promise.all(Object.values(bike.tools).map((t) => t(db, {}, { now: NOW }, { DB: db })))),
		]);
		for (const secret of ["Home St", "Office Ave", "37.7749", "ride-77", "1764556200", "98765", "02:30"]) expect(out).not.toContain(secret);
	});

	test("the tools are reachable by name, longest included, over GET and RPC", async () => {
		const db = await imported();
		const worker = new Data({} as never, { DB: db } as Env);
		const res = await worker.fetch(new Request("https://d/v1/bike/longest"));
		expect(await res.json()).toMatchObject({ available: false });
		expect(await worker.call("bike", "totals")).toMatchObject({ rides: 1135 });
		expect((await worker.fetch(new Request("https://d/v1/bike/months?months=nope"))).status).toBe(400);
	});
});

describe("contract", () => {
	test("months parses with the schema /ask reads it with (@whois/domain/bike), empty and full", async () => {
		const db = testDB();
		expect(BikeMonths.parse(await bikeMonths(db, {}))).toEqual(await bikeMonths(db, {}));
		db.sqlite.exec(importSQL(CSV));
		const full = await bikeMonths(db, { months: 36 });
		expect(full.series.some((m) => m.known && m.to)).toBe(true);
		expect(BikeMonths.parse(full)).toEqual(full);
	});
});
