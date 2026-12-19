import { readFileSync } from "node:fs";
import { describe, expect, mock, test } from "bun:test";
import committedAmc from "../../../src/2026/data/amc.json";
import committedFilms from "../../../src/2026/data/amc-films.json";
import type { DB, Statement } from "../db";
import { fakeKV, testDB } from "../db.test-helper";
import { BadInput, type Env } from "../source";
import { CLIENT_ID, MCP_URL, REFRESH_KEY, rpcBody, TOKEN_URL, type Visit } from "./api";
import { collect } from "./collect";
import { fileRows, importSQL } from "./import";
import { snapshot } from "./read";
import { amcCounts, amcFilm, amcRecent, amcUpcoming } from "./tools";
import { AmcCounts, AmcFilmLookup, AmcRecent, AmcUpcoming } from "@whois/domain/amc";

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
const { amc } = await import("./index");

// 2026-12-12, after every showing in small() but its booking.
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

	test("the snapshot never carries an order's raw visit", async () => {
		const db = imported();
		db.sqlite.exec(`UPDATE amc_orders SET raw = '{"seats":"SEAT-ZZ9","valueCents":"987654","orderNumber":"ORD-XYZ-555"}'`);
		const json = JSON.stringify(await snapshot(db));
		for (const secret of ["SEAT-ZZ9", "987654", "ORD-XYZ-555", "valueCents"]) expect(json).not.toContain(secret);
	});
});

/** A small history: two films in three showings, and one booked ahead. */
function small(extra: object[] = []) {
	const db = testDB();
	const movies = [
		{ id: "AMCID-77", name: "Ferrari", poster: "https://amc-theatres-res.cloudinary.com/v1/amc-cdn/ferrari.jpg", theatre: "AMC Kabuki 8", date: "January 10, 2024", time: "7:45pm", day: "Wednesday", iso: "2024-01-10", start: "2024-01-10T19:45" },
		{ id: null, name: "Dune: Part Two", poster: null, theatre: "AMC Metreon 16", date: "March 1, 2024", time: "7:00pm", day: "Friday", iso: "2024-03-01", start: "2024-03-01T19:00" },
		{ id: null, name: "Dune: Part Two", poster: null, theatre: "AMC Kabuki 8", date: "March 9, 2024", time: "7:00pm", day: "Saturday", iso: "2024-03-09", start: "2024-03-09T19:00" },
		{ id: null, name: "Booked Ahead", poster: null, theatre: "AMC Kabuki 8", date: "January 1, 2027", time: "7:00pm", day: "Friday", iso: "2027-01-01", start: "2027-01-01T19:00", upcoming: true },
		...extra,
	];
	const films = {
		"ferrari-renamed": { title: "Ferrari", imdb_id: "tt3758542", primary_genre: "Biopic", amc_id: "AMCID-77" },
		"dune-part-two": { title: "Dune: Part Two", imdb_id: "tt15239678", primary_genre: "Sci-Fi", tmdb_poster: "/dune2.jpg" },
		"booked-ahead": { title: "Booked Ahead", imdb_id: "tt0000001", primary_genre: "Drama", poster: "https://example.com/hand.jpg", tmdb_poster: "/ignored.jpg" },
	};
	db.sqlite.exec(importSQL({ updated: "2026-12-12T13:00:00Z", movies }, films));
	db.sqlite.exec(`UPDATE amc_orders SET raw = '{"seats":"SEAT-ZZ9","valueCents":"987654","orderNumber":"ORD-XYZ-555"}'`);
	return db;
}

describe("tools", () => {
	test("recent: newest seen first, joined by AMC id or name; nothing booked ahead", async () => {
		const r = await amcRecent(small(), { limit: "2" }, { now: Date.parse("2026-12-01T14:00:00Z") / 1000 });
		expect(r.total).toBe(3);
		expect(r.films.map((f) => [f.name, f.date, f.genre])).toEqual([
			["Dune: Part Two", "2024-03-09", "Sci-Fi"],
			["Dune: Part Two", "2024-03-01", "Sci-Fi"],
		]);
		const all = await amcRecent(small(), {}, { now: Date.parse("2026-12-01T14:00:00Z") / 1000 });
		expect(all.films.at(-1)).toEqual({
			name: "Ferrari",
			date: "2024-01-10",
			day: "Wednesday",
			theatre: "AMC Kabuki 8",
			genre: "Biopic",
			imdb: "tt3758542",
			poster: "https://amc-theatres-res.cloudinary.com/image/upload/c_fill,ar_2:3,w_240/v1/amc-cdn/ferrari.jpg",
		});
	});

	test("seen and booked by the date alone: a stale flag can't drop a film, and today's showing is booked, not seen", async () => {
		const db = small([
			// Flagged by a collect before its date, and none since.
			{ id: null, name: "Stale Flag", poster: null, theatre: "AMC Kabuki 8", date: "November 20, 2026", time: "7:00pm", day: "Friday", iso: "2026-11-20", start: "2026-11-20T19:00", upcoming: true },
			{ id: null, name: "Tonight", poster: null, theatre: "AMC Metreon 16", date: "December 1, 2026", time: "9:00pm", day: "Tuesday", iso: "2026-12-01", start: "2026-12-01T21:00" },
		]);
		const now = { now: Date.parse("2026-12-01T20:00:00Z") / 1000 };
		expect((await amcRecent(db, {}, now)).films.map((f) => f.name)).toEqual(["Stale Flag", "Dune: Part Two", "Dune: Part Two", "Ferrari"]);
		expect((await amcUpcoming(db, now)).films.map((f) => f.name)).toEqual(["Tonight", "Booked Ahead"]);
		expect((await amcFilm(db, { name: "stale flag" }, now)).found).toBe(true);
	});

	// The homepage card picks its posters with the same rule
	// (@whois/domain/amc-rules filmPoster).
	test("posters: hand, then TMDB, then AMC", async () => {
		const db = small();
		const tools = Object.fromEntries(
			[...(await amcRecent(db, { limit: 25 }, { now: NOW })).films, ...(await amcUpcoming(db, { now: NOW })).films].map((f) => [f.name, f.poster]),
		);
		expect(tools["Ferrari"]).toBe("https://amc-theatres-res.cloudinary.com/image/upload/c_fill,ar_2:3,w_240/v1/amc-cdn/ferrari.jpg");
		expect(tools["Dune: Part Two"]).toBe("https://image.tmdb.org/t/p/w185/dune2.jpg");
		expect(tools["Booked Ahead"]).toBe("https://example.com/hand.jpg");
	});

	test("upcoming: today or later, soonest first, no theatre, time or ids", async () => {
		const db = small([{ id: null, name: "Tonight", poster: null, theatre: "AMC Metreon 16", date: "December 12, 2026", time: "9:00pm", day: "Saturday", iso: "2026-12-12", start: "2026-12-12T21:00" }]);
		// 2026-12-12 at 10pm Pacific is already the 13th in UTC: tonight's showing still counts as today.
		const tonight = Date.parse("2026-12-13T06:00:00Z") / 1000;
		expect(await amcUpcoming(db, { now: tonight })).toEqual({
			films: [
				{ name: "Tonight", date: "2026-12-12", day: "Saturday", genre: "Other", imdb: null, poster: null },
				{ name: "Booked Ahead", date: "2027-01-01", day: "Friday", genre: "Drama", imdb: "tt0000001", poster: "https://example.com/hand.jpg" },
			],
		});
		const json = JSON.stringify(await amcUpcoming(db, { now: tonight }));
		for (const secret of ["AMC Kabuki", "AMC Metreon", "7:00pm", "9:00pm", "SEAT-ZZ9", "987654", "AMCID-77"]) expect(json).not.toContain(secret);
		expect((await amcUpcoming(db, { now: Date.parse("2027-01-02T20:00:00Z") / 1000 })).films).toEqual([]);
	});

	test("counts by genre, theatre, month and year, from and through inclusive dates", async () => {
		const db = small();
		expect((await amcCounts(db, {}, { now: NOW })).counts).toEqual([
			{ key: "Sci-Fi", films: 2 },
			{ key: "Biopic", films: 1 },
		]);
		expect((await amcCounts(db, { by: "theatre" }, { now: NOW })).counts[0]).toEqual({ key: "AMC Kabuki 8", films: 2 });
		expect((await amcCounts(db, { by: "month" }, { now: NOW })).counts).toEqual([
			{ key: "2024-01", films: 1 },
			{ key: "2024-03", films: 2 },
		]);
		expect(await amcCounts(db, { by: "year", from: "2024-03-01", through: "2024-03-09" }, { now: NOW })).toEqual({
			by: "year",
			from: "2024-03-01",
			through: "2024-03-09",
			total: 2,
			counts: [{ key: "2024", films: 2 }],
		});
		expect(await amcCounts(db, { by: "year", from: "2027-01-01" }, { now: NOW })).toEqual({ by: "year", from: null, through: null, total: 0, counts: [] });
		await expect(amcCounts(db, { by: "price" }, { now: NOW })).rejects.toBeInstanceOf(BadInput);
		await expect(amcCounts(db, { from: "2024" }, { now: NOW })).rejects.toBeInstanceOf(BadInput);
		await expect(amcCounts(db, { through: 20240101 }, { now: NOW })).rejects.toBeInstanceOf(BadInput);
	});

	test("film: by name, punctuation aside, or a part of one; a miss offers candidates", async () => {
		const db = small();
		const dune = await amcFilm(db, { name: "dune part two" }, { now: NOW });
		expect(dune).toMatchObject({ found: true, name: "Dune: Part Two", genre: "Sci-Fi", imdb: "tt15239678" });
		expect(dune.found && dune.showings).toHaveLength(2);
		expect(await amcFilm(db, { name: "booked ahead" }, { now: NOW })).toEqual({ name: "booked ahead", found: false, candidates: [] });
		// Whole words only: a letter isn't a film.
		expect(await amcFilm(db, { name: "r" }, { now: NOW })).toEqual({ name: "r", found: false, candidates: [] });
		await expect(amcFilm(db, { name: "" }, { now: NOW })).rejects.toBeInstanceOf(BadInput);
	});

	test("film: a leading The, a year, or the film's first words find it, with its latest poster", async () => {
		const db = small([{ id: null, name: "Dune", poster: null, theatre: "AMC Metreon 16", date: "October 22, 2021", time: "7:00pm", day: "Friday", iso: "2021-10-22", start: "2021-10-22T19:00" }]);
		for (const name of ["THE Dune: Part Two", "Dune Part Two (2024)", "dune-part-two 2024"])
			expect(await amcFilm(db, { name }, { now: NOW })).toMatchObject({ found: true, name: "Dune: Part Two", poster: "https://image.tmdb.org/t/p/w185/dune2.jpg" });
		// An exact title wins over the films it begins.
		expect(await amcFilm(db, { name: "Dune (2021)" }, { now: NOW })).toMatchObject({ found: true, name: "Dune", showings: [{ date: "2021-10-22" }] });
		// Several films: the most recently seen first.
		const spidey = small([
			{ id: null, name: "Spider-Man: No Way Home", poster: null, theatre: "AMC Metreon 16", date: "December 18, 2021", time: "5:40pm", day: "Saturday", iso: "2021-12-18", start: "2021-12-18T17:40" },
			{ id: null, name: "Spider-Man: Across the Spider-Verse", poster: null, theatre: "AMC Metreon 16", date: "June 3, 2023", time: "5:40pm", day: "Saturday", iso: "2023-06-03", start: "2023-06-03T17:40" },
		]);
		expect(await amcFilm(spidey, { name: "spider man" }, { now: NOW })).toEqual({ name: "spider man", found: false, candidates: ["Spider-Man: Across the Spider-Verse", "Spider-Man: No Way Home"] });
	});

	test("an empty DB answers with the same keys", async () => {
		const db = testDB();
		const ctx = { now: NOW };
		expect(await amcRecent(db, {}, ctx)).toEqual({ total: 0, films: [] });
		expect(await amcUpcoming(db, ctx)).toEqual({ films: [] });
		expect(await amcCounts(db, {}, ctx)).toEqual({ by: "genre", from: null, through: null, total: 0, counts: [] });
		expect(await amcFilm(db, { name: "Dune" }, ctx)).toEqual({ name: "Dune", found: false, candidates: [] });
	});

	test("bad inputs are BadInput", async () => {
		const db = small();
		const ctx = { now: NOW };
		for (const limit of ["0", "x", 1.5]) await expect(amcRecent(db, { limit }, ctx)).rejects.toBeInstanceOf(BadInput);
		for (const name of ["", "  ", "!!", "x".repeat(121), 7]) await expect(amcFilm(db, { name }, ctx)).rejects.toBeInstanceOf(BadInput);
		expect((await amcRecent(db, { limit: "99" }, ctx)).films).toHaveLength(3);
	});

	test("no tool output carries a price, seat, order number or AMC id", async () => {
		const db = small();
		const outputs = [
			await amcRecent(db, { limit: 25 }, { now: NOW }),
			...(await Promise.all(["genre", "theatre", "month", "year"].map((by) => amcCounts(db, { by }, { now: NOW })))),
			await amcFilm(db, { name: "Ferrari" }, { now: NOW }),
			await amcFilm(db, { name: "e" }, { now: NOW }),
		];
		const json = JSON.stringify(outputs);
		for (const secret of ["SEAT-ZZ9", "987654", "ORD-XYZ-555", "AMCID-77", "Booked Ahead"]) expect(json).not.toContain(secret);
	});
});

// ── A fake Cinemoo, Wikidata and TMDB ─────────────────────────────────────

// Saturday 2026-12-12 13:47 UTC: the made-up visits below are dated around it.
const RUN = Date.parse("2026-12-12T13:47:00Z") / 1000;
/** Noon UTC on the day the committed amc.json was written: a run then marks
 *  the same bookings `upcoming` as the nightly did (a fixed date would not,
 *  once a booked showing has passed), in any zone a test runs in. */
const WRITTEN = Date.parse(`${committedAmc.updated.slice(0, 10)}T12:00:00Z`) / 1000;
const writtenIso = new Date(WRITTEN * 1000).toISOString();

/** A visit as list_visits answers it, with the private fields filled. */
function visit(title: string, date: string, time: string | null, theatre: string | null, extra: Partial<Visit> = {}): Visit {
	return {
		id: `visit-${date}-${title}`.replace(/\W+/g, "-"),
		date,
		time,
		title,
		titleAsEmailed: title.toUpperCase(),
		year: Number(date.slice(0, 4)),
		runtimeMinutes: 120,
		chain: "amc",
		theatre,
		format: "IMAX",
		auditorium: "AUD-77",
		seats: ["SEAT-ZZ9"],
		rating: null,
		onPass: true,
		isEntourage: false,
		excluded: false,
		excludedReason: null,
		status: "active",
		needsReview: false,
		source: "email",
		ticketValueCents: 987654,
		ticketValueSource: "price",
		outOfPocketCents: 0,
		surchargeNote: null,
		posterPath: null,
		...extra,
	};
}

/** The committed history as Cinemoo's visits: the same showings, as visits. */
const committedVisits = () => committedAmc.movies.map((m) => visit(m.name, m.iso, m.start ? `${m.start.slice(11)}:00` : null, m.theatre));

interface Fake {
	fetch: (url: string, init: RequestInit) => Promise<Response>;
	tokens: ReturnType<typeof fakeKV>;
	log: string[];
	offsets: number[];
	sessions: (string | null)[];
}

function fake(visits: Visit[], opts: { sse?: boolean; session?: string; pageSize?: number; refuse?: number; failPut?: boolean; noRotate?: boolean; wikidata?: Record<string, unknown[]>; tmdb?: Record<string, unknown> } = {}): Fake {
	const log: string[] = [];
	const offsets: number[] = [];
	const sessions: (string | null)[] = [];
	const tokens = fakeKV(REFRESH_KEY, "RT-1", log, opts.failPut ? 3 : 0);
	const answer = (id: unknown, result: unknown, headers: Record<string, string> = {}) => {
		const msg = JSON.stringify({ jsonrpc: "2.0", id, result });
		return opts.sse
			? new Response(`event: message\ndata: ${msg}\n\n`, { headers: { "content-type": "text/event-stream", ...headers } })
			: new Response(msg, { headers: { "content-type": "application/json", ...headers } });
	};
	async function f(url: string, init: RequestInit): Promise<Response> {
		const h = new Headers(init.headers);
		if (url === TOKEN_URL) {
			log.push("token");
			const form = new URLSearchParams(String(init.body));
			expect(Object.fromEntries(form)).toEqual({ grant_type: "refresh_token", refresh_token: tokens.store.get(REFRESH_KEY), client_id: CLIENT_ID, resource: MCP_URL });
			if (opts.refuse) return Response.json({ error: "invalid_grant", error_description: `bad ${tokens.store.get(REFRESH_KEY)}` }, { status: opts.refuse });
			return Response.json({ access_token: "AT-1", token_type: "Bearer", expires_in: 3600, refresh_token: opts.noRotate ? tokens.store.get(REFRESH_KEY) : "RT-2", scope: "cinemoo:read" });
		}
		if (url === MCP_URL) {
			expect(h.get("authorization")).toBe("Bearer AT-1");
			expect(h.get("accept")).toContain("text/event-stream");
			sessions.push(h.get("mcp-session-id"));
			const body = JSON.parse(String(init.body));
			log.push(`mcp ${body.method}`);
			if (body.method === "initialize") return answer(body.id, { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "cinemoo" } }, opts.session ? { "mcp-session-id": opts.session } : {});
			if (body.method === "notifications/initialized") return new Response(null, { status: 202 });
			expect(body.method).toBe("tools/call");
			expect(body.params.name).toBe("list_visits");
			const { offset, limit, includeExcluded } = body.params.arguments;
			expect(includeExcluded).toBe(true);
			offsets.push(offset);
			const n = Math.min(limit, opts.pageSize ?? limit);
			const page = visits.slice(offset, offset + n);
			const content = { visits: page, total: visits.length, offset, limit: n, hasMore: offset + page.length < visits.length };
			return answer(body.id, { content: [{ type: "text", text: JSON.stringify(content) }], structuredContent: content });
		}
		if (url.startsWith("https://query.wikidata.org/")) {
			log.push("wikidata");
			const q = new URL(url).searchParams.get("query")!;
			const title = Object.keys(opts.wikidata ?? {}).find((t) => q.includes(JSON.stringify(t)));
			return Response.json({ results: { bindings: title ? opts.wikidata![title] : [] } });
		}
		if (url.startsWith("https://api.themoviedb.org/3/")) {
			log.push("tmdb");
			const path = new URL(url).pathname.slice(2);
			const body = opts.tmdb?.[path];
			return body ? Response.json(body) : Response.json({ results: [], movie_results: [] });
		}
		throw new Error(`unexpected fetch ${url}`);
	}
	return { fetch: f, tokens, log, offsets, sessions };
}

/** The imported committed files, with every D1 batch logged in `log`, and
 *  run() answered with D1's `meta.last_row_id` (index.ts's runs table reads it). */
function loggedDB(log: string[] = []): DB & { sqlite: ReturnType<typeof testDB>["sqlite"] } {
	const db = imported();
	const d1 = (st: Statement): Statement => ({
		...st,
		bind: (...v: unknown[]) => d1(st.bind(...v)),
		run: async () => ({ meta: { last_row_id: Number(((await st.run()) as { lastInsertRowid: number }).lastInsertRowid) } }),
	});
	return { ...db, prepare: (sql) => d1(db.prepare(sql)), batch: async (s) => (log.push("d1.batch"), db.batch(s)) };
}

const count = (db: ReturnType<typeof testDB>, t: string) => (db.sqlite.query(`SELECT count(*) AS n FROM ${t}`).get() as { n: number }).n;

describe("collect: the token", () => {
	test("the rotated refresh token is in KV before anything is written to D1", async () => {
		const f = fake(committedVisits(), { sse: true });
		const db = loggedDB(f.log);
		const r = await collect(db, { fetch: f.fetch, tokens: f.tokens, sleep: async () => {} }, RUN);
		expect(f.tokens.store.get(REFRESH_KEY)).toBe("RT-2");
		expect(r.rotated).toBe(true);
		expect(f.log.indexOf("kv.put cinemoo_refresh_token=RT-2")).toBe(f.log.indexOf("token") + 1);
		expect(f.log.indexOf("kv.put cinemoo_refresh_token=RT-2")).toBeLessThan(f.log.indexOf("mcp initialize"));
		expect(f.log.filter((l) => l === "d1.batch")).toHaveLength(1);
		expect(f.log.indexOf("d1.batch")).toBeGreaterThan(f.log.indexOf("kv.put cinemoo_refresh_token=RT-2"));
	});

	test("a failed KV write fails the run: nothing written, Cinemoo not asked for data", async () => {
		const f = fake([visit("New Film", "2026-12-01", "19:00:00", "AMC Metreon 16")], { failPut: true });
		const db = loggedDB(f.log);
		await expect(collect(db, { fetch: f.fetch, tokens: f.tokens, sleep: async () => {} }, RUN)).rejects.toThrow(/could NOT store the rotated refresh token/);
		expect(f.log).toEqual(["token", "kv.put failed", "kv.put failed", "kv.put failed"]);
		expect(f.tokens.store.get(REFRESH_KEY)).toBe("RT-1");
		expect(count(db, "amc_orders")).toBe(committedAmc.movies.length);
	});

	test("a refused token says to re-seed, never quotes the answer, and writes nothing", async () => {
		const f = fake(committedVisits(), { refuse: 400 });
		const db = loggedDB(f.log);
		const err = await collect(db, { fetch: f.fetch, tokens: f.tokens }, RUN).catch((e: Error) => e);
		expect(String(err)).toContain("re-seed cinemoo_refresh_token");
		expect(String(err)).toContain("invalid_grant");
		expect(String(err)).not.toContain("RT-1");
		expect(f.log).toEqual(["token"]);
	});

	test("no token in KV, or amc_films never imported: fails before anything is spent", async () => {
		const f = fake(committedVisits());
		f.tokens.store.delete(REFRESH_KEY);
		await expect(collect(imported(), { fetch: f.fetch, tokens: f.tokens }, RUN)).rejects.toThrow("No cinemoo_refresh_token in TOKENS");
		const g = fake(committedVisits());
		await expect(collect(testDB(), { fetch: g.fetch, tokens: g.tokens }, RUN)).rejects.toThrow("amc_films is empty");
		expect(g.log).toEqual([]);
	});

	test("an answer with the same refresh token stores nothing and still runs", async () => {
		const f = fake(committedVisits(), { noRotate: true });
		const r = await collect(loggedDB(f.log), { fetch: f.fetch, tokens: f.tokens, sleep: async () => {} }, RUN);
		expect(r.rotated).toBe(false);
		expect(f.log.filter((l) => l.startsWith("kv.put"))).toEqual([]);
	});
});

describe("collect: the visits", () => {
	test("pages by offset until hasMore is false, keeping the session id if given", async () => {
		const many = Array.from({ length: 450 }, (_, i) => visit(`Film ${i}`, "2025-01-01", "19:00:00", "AMC Kabuki 8"));
		const f = fake(many, { session: "sess-9", wikidata: {} });
		const r = await collect(imported(), { fetch: f.fetch, tokens: f.tokens, sleep: async () => {} }, RUN);
		expect(f.offsets).toEqual([0, 200, 400]);
		expect(r.visits).toBe(450);
		expect(f.sessions[0]).toBeNull();
		expect(f.sessions.slice(1).every((s) => s === "sess-9")).toBe(true);
	});

	test("JSON and SSE answers read the same", () => {
		const msg = { jsonrpc: "2.0", id: 3, result: { ok: 1 } };
		expect(rpcBody(JSON.stringify(msg), "application/json", 3)).toEqual(msg);
		const sse = `event: message\r\ndata: {"jsonrpc":"2.0","method":"notifications/progress"}\r\n\r\nevent: message\r\ndata: ${JSON.stringify(msg)}\r\n\r\n`;
		expect(rpcBody(sse, "text/event-stream", 3)).toEqual(msg);
		expect(rpcBody("", "application/json", 3)).toBeNull();
	});

	test("the committed history, as visits, is the committed amc.json: same movies, AMC posters kept", async () => {
		for (const sse of [false, true]) {
			const f = fake(committedVisits(), { sse });
			const db = imported();
			const r = await collect(db, { fetch: f.fetch, tokens: f.tokens, sleep: async () => {} }, WRITTEN);
			const snap = await snapshot(db);
			expect(snap.amc.movies).toEqual(committedAmc.movies);
			expect(snap.amc.updated).toBe(writtenIso);
			// Every film is cached and no token for TMDB: nothing asked, nothing written.
			expect(snap.films).toEqual(committedFilms);
			expect(r.films).toBe(0);
			expect(f.log).not.toContain("wikidata");
		}
	});

	test("the skip rules: excluded, cancelled, refunded, unconfirmed and undated visits dropped", async () => {
		const visits = [
			visit("Ferrari", "2024-01-10", "19:45:00", "AMC Kabuki 8"),
			visit("Ferrari", "2024-01-10", "19:45:00", "AMC Kabuki 8", { excluded: true, excludedReason: "another ticket for this showing" }),
			visit("Cancelled Film", "2024-02-01", "19:00:00", "AMC Kabuki 8", { status: "cancelled" }),
			visit("Refunded Film", "2024-02-02", "19:00:00", "AMC Kabuki 8", { status: "refunded" }),
			visit("Unsure Film", "2024-02-03", "19:00:00", "AMC Kabuki 8", { needsReview: true }),
			visit("Your AMC Order Number 781465127 from 12/25/2023", "2023-12-25", null, null),
			visit("No Date", "", null, "AMC Kabuki 8"),
			visit("Matinee", "2024-03-01", null, null),
			visit("Booked Ahead", "2026-12-23", "19:00:00", "AMC Metreon 16"),
		];
		const f = fake(visits);
		const db = imported();
		const r = await collect(db, { fetch: f.fetch, tokens: f.tokens, sleep: async () => {} }, RUN);
		const movies = (await snapshot(db)).amc.movies;
		expect(movies.map((m) => [m.name, m.iso, m.time, m.theatre, m.upcoming ?? false])).toEqual([
			["Ferrari", "2024-01-10", "7:45pm", "AMC Kabuki 8", false],
			["Matinee", "2024-03-01", null, null, false],
			["Booked Ahead", "2026-12-23", "7:00pm", "AMC Metreon 16", true],
		]);
		expect(r).toMatchObject({ visits: 9, movies: 3, upcoming: 1 });
	});
});

describe("collect: the films", () => {
	const wikidata = {
		"Brand New": [
			{ item: { value: "http://www.wikidata.org/entity/Q1" }, ordinal: { value: "0" }, imdb: { value: "tt0000001" }, date: { value: "2026-11-20T00:00:00Z" }, genre: { value: "science fiction film" } },
		],
	};
	const tmdb = { "/find/tt0000001": { movie_results: [{ id: 42, title: "Brand New", poster_path: "/brandnew.jpg" }] } };

	function withNew(extra: Visit[] = []) {
		return [...committedVisits(), visit("Brand New", "2026-12-05", "19:00:00", "AMC Metreon 16", { posterPath: "/cinemoo-brandnew.jpg" }), ...extra];
	}

	test("a new film gains Wikidata's IMDb id and genre and TMDB's poster; only it is written", async () => {
		const f = fake(withNew(), { wikidata, tmdb });
		const db = imported();
		const r = await collect(db, { fetch: f.fetch, tokens: f.tokens, tmdbToken: "v4-token", sleep: async () => {} }, RUN);
		const films = (await snapshot(db)).films;
		expect(films["brand-new"]).toEqual({ title: "Brand New", imdb_id: "tt0000001", primary_genre: "Sci-Fi", tmdb_id: 42, tmdb_poster: "/brandnew.jpg" });
		expect(r.changed).toContain("brand-new");
		// The committed films that TMDB was asked about again (checked over a week ago) are stamped; none else changed.
		const { "brand-new": _, ...rest } = films;
		for (const [k, e] of Object.entries(rest)) {
			if (!r.changed.includes(k)) expect(e).toEqual((committedFilms as Record<string, unknown>)[k]);
		}
	});

	test("TMDB with no poster, or no TMDB token: Cinemoo's posterPath; a hand opt-out stays out", async () => {
		const f = fake(withNew([visit("Air", "2023-04-05", "19:00:00", "AMC Kabuki 8", { posterPath: "/cinemoo-air.jpg" })]), { wikidata });
		const db = imported();
		db.sqlite.exec("UPDATE amc_films SET tmdb_poster = NULL, tmdb_opt_out = 1 WHERE key = 'air'");
		await collect(db, { fetch: f.fetch, tokens: f.tokens, tmdbToken: null, sleep: async () => {} }, RUN);
		const films = (await snapshot(db)).films;
		expect(films["brand-new"]!.tmdb_poster).toBe("/cinemoo-brandnew.jpg");
		expect(films.air!.tmdb_poster).toBeNull();
		expect(f.log).not.toContain("tmdb");
	});

	test("a hand edit in D1 survives a run; Wikidata down is retried, not a failure", async () => {
		const f = fake(withNew(), { tmdb });
		const db = imported();
		db.sqlite.exec("UPDATE amc_films SET primary_genre = 'Drama' WHERE key = 'air'");
		const failing = { ...f, fetch: async (url: string, init: RequestInit) => (url.startsWith("https://query.wikidata.org/") ? new Response("busy", { status: 503 }) : f.fetch(url, init)) };
		const r = await collect(db, { fetch: failing.fetch, tokens: f.tokens, sleep: async () => {} }, RUN);
		const films = (await snapshot(db)).films;
		expect(films.air!.primary_genre).toBe("Drama");
		// Not cached: tomorrow's run asks again.
		expect(films["brand-new"]).toBeUndefined();
		expect(r.failed).toBe(1);
		expect((await snapshot(db)).amc.movies.filter((m) => !m.upcoming).at(-1)!.name).toBe("Brand New");
	});
});

describe("privacy", () => {
	test("the snapshot and the tools never carry a visit's seats, prices, ids or auditorium", async () => {
		const f = fake([...committedVisits(), visit("Booked Ahead", "2026-12-23", "19:00:00", "AMC Kabuki 8")]);
		const db = imported();
		await collect(db, { fetch: f.fetch, tokens: f.tokens, sleep: async () => {} }, RUN);
		// D1 keeps them, privately.
		expect((db.sqlite.query("SELECT raw FROM amc_orders LIMIT 1").get() as { raw: string }).raw).toContain("SEAT-ZZ9");
		const now = RUN;
		const outputs = [
			await snapshot(db),
			await amcRecent(db, { limit: 25 }, { now }),
			...(await Promise.all(["genre", "theatre", "month", "year"].map((by) => amcCounts(db, { by }, { now })))),
			await amcFilm(db, { name: "Dune" }, { now }),
		];
		const json = JSON.stringify(outputs);
		for (const secret of ["SEAT-ZZ9", "987654", "AUD-77", "visit-", "ticketValue", "email"]) expect(json).not.toContain(secret);
		expect(JSON.stringify(outputs.slice(1))).not.toContain("Booked Ahead");
	});
});

describe("the Worker", () => {
	test("the tools are reachable by name over GET and RPC", async () => {
		const worker = new Data({} as never, { DB: imported() } as never);
		const res = await worker.fetch(new Request("https://data/v1/amc/recent?limit=2"));
		expect(res.status).toBe(200);
		expect(((await res.json()) as { films: unknown[] }).films).toHaveLength(2);
		expect((await worker.fetch(new Request("https://data/v1/amc/counts?by=price"))).status).toBe(400);
		expect(await worker.call("amc", "film", { name: "Dune: Part Two" })).toMatchObject({ found: true, name: "Dune: Part Two" });
		expect(await worker.call("amc", "upcoming")).toHaveProperty("films");
	});


	test("a run stores the snapshot, and GET /v1/snapshot/amc serves it", async () => {
		const f = fake(committedVisits());
		const db = loggedDB();
		const env = { DB: db, TOKENS: f.tokens } as unknown as Env;
		const worker = new Data({} as never, env as never);
		expect((await worker.fetch(new Request("https://data/v1/snapshot/amc"))).status).toBe(404);
		const realFetch = globalThis.fetch;
		globalThis.fetch = f.fetch as typeof fetch;
		try {
			await run(env, amc, WRITTEN);
		} finally {
			globalThis.fetch = realFetch;
		}
		const res = await worker.fetch(new Request("https://data/v1/snapshot/amc"));
		expect(res.status).toBe(200);
		expect(res.headers.get("x-built-at")).toBe(writtenIso);
		const body = await res.json();
		expect(body.amc.movies).toEqual(committedAmc.movies);
		expect(body.films).toEqual(committedFilms);
		const runRow = db.sqlite.query("SELECT ok, rows FROM runs WHERE source = 'amc'").get();
		expect(runRow).toEqual({ ok: 1, rows: committedAmc.movies.length });
	});
});

describe("contract", () => {
	// The /ask Worker parses these answers with the same schemas
	// (worker/src/sources/amc.ts): run the real tools, as the Worker calls
	// them, on the committed history and on an empty DB.
	test("every tool's answer parses with its @whois/domain schema", async () => {
		const schemas = { recent: AmcRecent, upcoming: AmcUpcoming, counts: AmcCounts, film: AmcFilmLookup };
		expect(Object.keys(amc.tools).sort()).toEqual(Object.keys(schemas).sort());
		const calls: [keyof typeof schemas, Record<string, unknown>][] = [
			["recent", { limit: "25" }],
			["upcoming", {}],
			...["genre", "theatre", "month", "year"].map((by): [keyof typeof schemas, Record<string, unknown>] => ["counts", { by, from: "2024-01-01" }]),
			["film", { name: "Dune" }],
			["film", { name: "the" }],
		];
		for (const db of [imported(), testDB()])
			for (const [tool, input] of calls) {
				const answer = await amc.tools[tool]!(db, input, { now: NOW }, {} as Env);
				expect(schemas[tool].parse(answer)).toEqual(answer as never);
			}
	});
});

describe("the nightly's pull", () => {
	const amcText = readFileSync(new URL("../../../src/2026/data/amc.json", import.meta.url), "utf8");
	const filmsText = readFileSync(new URL("../../../src/2026/data/amc-films.json", import.meta.url), "utf8");

	// Key order and all: the nightly writes each as pretty JSON and checks the
	// committed files (tools/data/lib.test.ts).
	test("the imported D1's snapshot becomes the committed files byte for byte", async () => {
		const snap = JSON.parse(JSON.stringify(await snapshot(imported())));
		const pretty = (v: unknown) => `${JSON.stringify(v, null, "\t")}\n`;
		expect(pretty(snap.amc)).toBe(amcText);
		expect(pretty(snap.films)).toBe(filmsText);
	});
});
