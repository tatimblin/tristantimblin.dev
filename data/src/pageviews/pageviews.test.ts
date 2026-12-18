import { describe, expect, mock, test } from "bun:test";
import committed from "../../../src/data/pageviews.json";
import { testDB } from "../db.test-helper";
import { BadInput, type Env } from "../source";
import { collect } from "./collect";
import { client, dateRange, hitsPage, requestChunks, retryDelay, type Get } from "./api";
import { importSQL } from "./import";
import { snapshot } from "./read";
import { forSite, knownPaths, type Ledger } from "@whois/domain/pageviews";
import { PageviewsTop, PageviewsTrend } from "@whois/domain/pageviews-tools";
import { pageviewsPage, pageviewsTop, pageviewsTrend } from "./tools";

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
const { default: Data } = await import("../index");

// 2026-12-12 14:00 UTC: the window ends 2026-12-11.
const NOW = Date.parse("2026-12-12T14:00:00Z") / 1000;
const SLUGS = { posts: ["mega-desk", "tahoe-mountain-hair"], demos: ["sutro"] };

interface Site {
	totals: Record<string, number>;
	hits: { path_id: number; path: string; event?: boolean; days: Record<string, number> }[];
}

/** A GoatCounter holding `site`, answering in the shapes of its api.json,
 *  two hits to a page so the paging is walked. */
function respond(site: Site, path: string, query: string) {
	const q = new URLSearchParams(query);
	const from = q.get("start")!.slice(0, 10);
	const to = q.get("end")!.slice(0, 10);
	const inRange = (days: Record<string, number>) =>
		Object.entries(days)
			.filter(([d]) => d >= from && d <= to)
			.map(([day, daily]) => ({ day, daily, hourly: [] }));
	if (path === "/stats/total") return { total: 0, total_events: 0, total_utc: 0, stats: inRange(site.totals) };
	const exclude = new Set((q.get("exclude_paths") ?? "").split(",").filter(Boolean).map(Number));
	const left = site.hits.filter((h) => !exclude.has(h.path_id) && inRange(h.days).length);
	const page = left.slice(0, 2);
	return {
		total: 0,
		more: left.length > 2,
		hits: page.map((h) => ({ path_id: h.path_id, path: h.path, title: "", event: h.event ?? false, count: 0, max: 0, stats: inRange(h.days) })),
	};
}

function fakeFetch(site: Site, log: string[] = []) {
	return (async (url: string) => {
		const u = new URL(url);
		log.push(u.pathname);
		return Response.json(respond(site, u.pathname.replace("/api/v0", ""), u.search.slice(1)));
	}) as unknown as typeof fetch;
}

const fakeGet = (site: Site): Get => client("tristantimblin", "key", fakeFetch(site), async () => {});

/** The site's file for a run through `until`: days from the first counted
 *  one, zero-filled, and the given path rows and totals. */
const ledger = (until: string, counted: Record<string, number>, pathDays: Ledger["pathDays"], paths: Ledger["paths"]): Ledger => ({
	updated: until,
	source: "goatcounter",
	code: "tristantimblin",
	metric: "visitors",
	days: dateRange(Object.keys(counted)[0]!, until).map((date) => ({ date, visitors: counted[date] ?? 0 })),
	pathDays,
	paths,
});

const SITE: Site = {
	totals: { "2026-06-30": 3, "2026-07-29": 0, "2026-07-30": 10, "2026-08-02": 0, "2026-08-03": 20, "2026-11-20": 7, "2026-12-11": 9, "2026-12-12": 4 },
	hits: [
		{ path_id: 1, path: "/txt/mega-desk/", days: { "2026-07-30": 4, "2026-11-20": 3, "2026-12-11": 2 } },
		{ path_id: 2, path: "/TXT/Mega-Desk?utm_source=feed", days: { "2026-12-11": 1 } },
		{ path_id: 3, path: "/demo/sutro/", days: { "2026-08-03": 5, "2026-12-12": 1 } },
		{ path_id: 4, path: "/", days: { "2026-08-03": 12, "2026-11-20": 4 } },
		{ path_id: 5, path: "/txt/an-old-draft/", days: { "2026-11-20": 1 } },
		{ path_id: 6, path: "click-read", event: true, days: { "2026-11-20": 5 } },
		{ path_id: 7, path: "//evil.example/x", days: { "2026-11-20": 9 } },
	],
};

describe("collect", () => {
	test("a first run backfills from 2026-07-01, and the snapshot narrowed to the site is the lib's ledger", async () => {
		const db = testDB();
		const r = await collect(db, fakeGet(SITE), "tristantimblin", NOW);
		expect(r).toMatchObject({ since: "2026-07-01", until: "2026-12-11", reason: "backfill" });
		const snap = await snapshot(db);
		// Every page is kept, normalised, without events or junk.
		expect([...new Set(snap.pathDays.map((p) => p.path))].sort()).toEqual(["/", "/demo/sutro/", "/txt/an-old-draft/", "/txt/mega-desk/"]);
		// Days from the first counted one (07-30; 06-30 is before the window),
		// only the site's pages, the two spellings of mega-desk summed.
		expect(forSite(snap, SLUGS)).toEqual(
			ledger(
				"2026-12-11",
				{ "2026-07-30": 10, "2026-08-03": 20, "2026-11-20": 7, "2026-12-11": 9 },
				[
					{ date: "2026-07-30", path: "/txt/mega-desk/", visitors: 4 },
					{ date: "2026-08-03", path: "/demo/sutro/", visitors: 5 },
					{ date: "2026-11-20", path: "/txt/mega-desk/", visitors: 3 },
					{ date: "2026-12-11", path: "/txt/mega-desk/", visitors: 3 },
				],
				{ "/demo/sutro/": { reads: 5, recent: 0 }, "/txt/mega-desk/": { reads: 10, recent: 6 } },
			),
		);
	});

	test("a nightly run replaces its 45 days, down as well as up, and keeps older rows", async () => {
		const db = testDB();
		await collect(db, fakeGet(SITE), "tristantimblin", NOW);
		// GoatCounter revises: a day goes down, a page drops out of the window,
		// and the old August rows are no longer served at all.
		const later: Site = {
			totals: { "2026-11-20": 5, "2026-12-11": 9, "2026-12-12": 6 },
			hits: [
				{ path_id: 1, path: "/txt/mega-desk/", days: { "2026-12-11": 2, "2026-12-12": 3 } },
				{ path_id: 3, path: "/demo/sutro/", days: { "2026-12-12": 1 } },
			],
		};
		const next = NOW + 86400;
		const r = await collect(db, fakeGet(later), "tristantimblin", next);
		expect(r).toMatchObject({ since: "2026-10-29", until: "2026-12-12", reason: "nightly" });
		const out = forSite(await snapshot(db), SLUGS);
		// 11-20 went down to 5 and lost its page row; August is kept.
		expect(out).toEqual(
			ledger(
				"2026-12-12",
				{ "2026-07-30": 10, "2026-08-03": 20, "2026-11-20": 5, "2026-12-11": 9, "2026-12-12": 6 },
				[
					{ date: "2026-07-30", path: "/txt/mega-desk/", visitors: 4 },
					{ date: "2026-08-03", path: "/demo/sutro/", visitors: 5 },
					{ date: "2026-12-11", path: "/txt/mega-desk/", visitors: 2 },
					{ date: "2026-12-12", path: "/demo/sutro/", visitors: 1 },
					{ date: "2026-12-12", path: "/txt/mega-desk/", visitors: 3 },
				],
				{ "/demo/sutro/": { reads: 6, recent: 1 }, "/txt/mega-desk/": { reads: 9, recent: 5 } },
			),
		);
		// Running it twice is the same as once.
		await collect(db, fakeGet(later), "tristantimblin", next);
		expect(forSite(await snapshot(db), SLUGS)).toEqual(out);
	});

	test("an empty window on a week-old ledger fails without writing", async () => {
		const db = testDB();
		await collect(db, fakeGet(SITE), "tristantimblin", NOW);
		const empty: Site = { totals: {}, hits: [] };
		await expect(collect(db, fakeGet(empty), "tristantimblin", NOW + 86400)).rejects.toThrow(/No visitors/);
		expect((await snapshot(db)).updated).toBe("2026-12-11");
	});

	test("spaces requests 300 ms apart and waits out a 429", async () => {
		const sleeps: number[] = [];
		let calls = 0;
		const f = (async () => {
			calls++;
			if (calls === 1) return new Response("slow down", { status: 429, headers: { "x-rate-limit-reset": "2" } });
			return Response.json({ stats: [] });
		}) as unknown as typeof fetch;
		const get = client("tristantimblin", "key", f, async (ms) => void sleeps.push(ms));
		await get("/stats/total", "");
		await get("/stats/total", "");
		expect(calls).toBe(3);
		expect(sleeps[0]).toBe(2100);
		expect(sleeps.slice(1).every((ms) => ms > 0 && ms <= 300)).toBe(true);
	});

	test("retries GoatCounter's spurious 404s and 5xx, then gives up", async () => {
		const notFound = "<html><body><h1>Not found</h1><p>Could not find the page</p></body></html>";
		let calls = 0;
		const flaky = (async () => (++calls <= 2 ? new Response(notFound, { status: 404 }) : Response.json({ stats: [] }))) as unknown as typeof fetch;
		const sleeps: number[] = [];
		await client("x", "k", flaky, async (ms) => void sleeps.push(ms))("/stats/total", "");
		expect(calls).toBe(3);
		expect(sleeps.filter((ms) => ms > 300)).toEqual([2000, 5000]);
		const down = (async () => new Response(notFound, { status: 404 })) as unknown as typeof fetch;
		await expect(client("x", "k", down, async () => {})("/stats/total", "start=a")).rejects.toThrow("GoatCounter /stats/total?start=a 404: Not found: Could not find the page");
	});

	test("an HTTP error or a changed shape fails loudly", async () => {
		const unauthorised = (async () => new Response("no", { status: 401 })) as unknown as typeof fetch;
		await expect(collect(testDB(), client("x", "k", unauthorised, async () => {}), "x", NOW)).rejects.toThrow(/401 \(bad API key\)/);
		const drift = (async () => Response.json({ total: 3 })) as unknown as typeof fetch;
		await expect(collect(testDB(), client("x", "k", drift, async () => {}), "x", NOW)).rejects.toThrow(/has the API changed/);
	});
});

describe("api", () => {
	test("requests pad a UTC day each side, never past today, in 30-day chunks that neither gap nor overlap", () => {
		expect(requestChunks("2026-10-10", "2026-10-20", "2026-10-21")).toEqual([{ start: "2026-10-09T00:00:00Z", end: "2026-10-21T23:59:59Z" }]);
		const chunks = requestChunks("2026-07-01", "2026-10-20", "2026-10-21");
		expect(chunks.length).toBe(4);
		expect(chunks[0]!.start).toBe("2026-06-30T00:00:00Z");
		expect(chunks.at(-1)!.end).toBe("2026-10-21T23:59:59Z");
		for (let i = 1; i < chunks.length; i++) expect(Date.parse(chunks[i]!.start) - Date.parse(chunks[i - 1]!.end)).toBe(1000);
	});

	test("retries 404s, 5xx and network errors three times; waits out a 429; fails at once on other 4xx", () => {
		expect([0, 1, 2, 3].map((attempt) => retryDelay(404, attempt))).toEqual([2_000, 5_000, 15_000, null]);
		expect(retryDelay(502, 0)).toBe(2_000);
		expect(retryDelay(0, 1)).toBe(5_000);
		expect(retryDelay(429, 0, "2")).toBe(2_100);
		expect(retryDelay(429, 0)).toBe(1_100);
		expect(retryDelay(429, 3, "2")).toBeNull();
		for (const status of [400, 401, 403]) expect(retryDelay(status, 0)).toBeNull();
	});

	test("a hit without path_id is drift", () => {
		expect(() => hitsPage({ hits: [{ path: "/" }] })).toThrow(/path_id/);
	});

	test("known paths come from the slugs, normalised", () => {
		expect([...knownPaths({ posts: ["Mega-Desk"], demos: ["sutro"] })]).toEqual(["/txt/mega-desk/", "/demo/sutro/"]);
	});
});

describe("import", () => {
	test("the committed ledger round-trips: import, snapshot, narrow gives the file back", async () => {
		const db = testDB();
		db.sqlite.exec(importSQL(committed));
		const slugs = {
			posts: Object.keys(committed.paths).filter((p) => p.startsWith("/txt/")).map((p) => p.split("/")[2]!),
			demos: Object.keys(committed.paths).filter((p) => p.startsWith("/demo/")).map((p) => p.split("/")[2]!),
		};
		expect(forSite(await snapshot(db), slugs)).toEqual(committed as unknown as Ledger);
		// A second import changes nothing.
		db.sqlite.exec(importSQL(committed));
		expect(forSite(await snapshot(db), slugs)).toEqual(committed as unknown as Ledger);
	});

	test("never overwrites what a run read, and the next run is nightly", async () => {
		const db = testDB();
		await collect(db, fakeGet(SITE), "tristantimblin", NOW);
		db.sqlite.exec(
			importSQL({ updated: "2026-12-01", code: "old", days: [{ date: "2026-07-30", visitors: 99 }], pathDays: [{ date: "2026-07-01", path: "/txt/mega-desk/", visitors: 2 }] }),
		);
		const snap = await snapshot(db);
		expect(snap).toMatchObject({ updated: "2026-12-11", code: "tristantimblin" });
		expect(snap.days.find((d) => d.date === "2026-07-30")?.visitors).toBe(10);
		expect(snap.pathDays[0]).toEqual({ date: "2026-07-01", path: "/txt/mega-desk/", visitors: 2 });
		expect((await collect(db, fakeGet(SITE), "tristantimblin", NOW)).reason).toBe("nightly");
	});

	test("refuses a malformed ledger and quotes strings", () => {
		expect(() => importSQL({ days: [] })).toThrow(/not a pageviews ledger/);
		expect(() => importSQL({ days: [{ date: "yesterday", visitors: 1 }], pathDays: [] })).toThrow(/bad day/);
		expect(importSQL({ days: [], pathDays: [{ date: "2026-08-01", path: "/txt/it's/", visitors: 1 }] })).toContain("'/txt/it''s/'");
	});
});

/** A DB after a first run on SITE. */
async function seeded() {
	const db = testDB();
	await collect(db, fakeGet(SITE), "tristantimblin", NOW);
	return db;
}

describe("tools", () => {
	test("top pages over a window: posts and demos only, GET strings accepted", async () => {
		const db = await seeded();
		expect(await pageviewsTop(db, {})).toEqual({
			window: "30d",
			kind: "all",
			from: "2026-11-12",
			through: "2026-12-11",
			pages: [
				{ path: "/txt/mega-desk/", reads: 6 },
				{ path: "/txt/an-old-draft/", reads: 1 },
			],
		});
		// All time runs from the first page row.
		expect(await pageviewsTop(db, { window: "all", kind: "demo", limit: "1" })).toMatchObject({ from: "2026-07-30", pages: [{ path: "/demo/sutro/", reads: 5 }] });
		expect((await pageviewsTop(db, { window: "all", limit: "50" })).pages).toHaveLength(3);
	});

	test("visitor trend by day and by week", async () => {
		const db = await seeded();
		const day = await pageviewsTrend(db, { days: "30" });
		expect(day).toMatchObject({ by: "day", from: "2026-11-12", through: "2026-12-11", total: 16 });
		expect(day.series).toHaveLength(30);
		const week = await pageviewsTrend(db, { days: "14", by: "week" });
		expect(week.series).toEqual([
			{ week: "2026-11-28", visitors: 0 },
			{ week: "2026-12-05", visitors: 9 },
		]);
		expect((await pageviewsTrend(db, { days: "9999" })).days).toBe(366);
	});

	test("all time runs from the first day with a visitor, by week or by month", async () => {
		const db = await seeded();
		const week = await pageviewsTrend(db, { days: "all" });
		// The zero day before counting began (Jul 29) isn't the start.
		expect(week).toMatchObject({ days: 135, by: "week", from: "2026-07-30", through: "2026-12-11", total: 46 });
		expect(week.series.reduce((s, r) => s + r.visitors, 0)).toBe(46);
		expect(await pageviewsTrend(db, { days: "all", by: "month" })).toMatchObject({
			series: [
				{ month: "2026-07", visitors: 10 },
				{ month: "2026-08", visitors: 20 },
				{ month: "2026-09", visitors: 0 },
				{ month: "2026-10", visitors: 0 },
				{ month: "2026-11", visitors: 7 },
				{ month: "2026-12", visitors: 9 },
			],
		});
	});

	test("one page by path or slug; a miss names the pages it might mean", async () => {
		const db = await seeded();
		expect(await pageviewsPage(db, { path: "mega-desk" })).toEqual({
			path: "/txt/mega-desk/",
			found: true,
			through: "2026-12-11",
			reads: 10,
			recent: 6,
			first: "2026-07-30",
			last: "2026-12-11",
			months: [
				{ month: "2026-07", reads: 4 },
				{ month: "2026-11", reads: 3 },
				{ month: "2026-12", reads: 3 },
			],
		});
		expect((await pageviewsPage(db, { path: "sutro" })).path).toBe("/demo/sutro/");
		expect(await pageviewsPage(db, { path: "/txt/nope" })).toEqual({ path: "/txt/nope/", found: false, through: "2026-12-11", candidates: [] });
		expect(await pageviewsPage(db, { path: "desk" })).toEqual({ path: "/txt/desk/", found: false, through: "2026-12-11", candidates: ["/txt/mega-desk/"] });
	});

	test("bad input is BadInput", async () => {
		const db = testDB();
		await expect(pageviewsTop(db, { window: "1y" })).rejects.toBeInstanceOf(BadInput);
		await expect(pageviewsTop(db, { kind: "home" })).rejects.toBeInstanceOf(BadInput);
		for (const limit of ["0", "-1", "1.5", "lots"]) await expect(pageviewsTop(db, { limit })).rejects.toBeInstanceOf(BadInput);
		await expect(pageviewsTrend(db, { days: "abc" })).rejects.toBeInstanceOf(BadInput);
		await expect(pageviewsTrend(db, { by: "year" })).rejects.toBeInstanceOf(BadInput);
		await expect(pageviewsPage(db, { path: "" })).rejects.toBeInstanceOf(BadInput);
		await expect(pageviewsPage(db, { path: "/" })).rejects.toBeInstanceOf(BadInput);
		await expect(pageviewsPage(db, { path: "/wp-admin/x" })).rejects.toBeInstanceOf(BadInput);
	});

	test("an empty DB answers with the same keys, through null", async () => {
		const [full, empty] = [await seeded(), testDB()];
		const keys = (o: object) => Object.keys(o).sort();
		expect(keys(await pageviewsTop(empty, {}))).toEqual(keys(await pageviewsTop(full, {})));
		expect(keys(await pageviewsTrend(empty, {}))).toEqual(keys(await pageviewsTrend(full, {})));
		expect(await pageviewsTop(empty, {})).toEqual({ window: "30d", kind: "all", from: null, through: null, pages: [] });
		expect(await pageviewsTrend(empty, {})).toEqual({ days: 30, by: "day", from: null, through: null, total: 0, series: [] });
		expect(await pageviewsTrend(empty, { days: "all" })).toEqual({ days: 0, by: "day", from: null, through: null, total: 0, series: [] });
		expect(await pageviewsPage(empty, { path: "mega-desk" })).toEqual({ path: "/txt/mega-desk/", found: false, through: null, candidates: [] });
	});
});

describe("contract", () => {
	test("the tools /ask reads answer in @whois/domain/pageviews-tools' shapes, empty too", async () => {
		for (const db of [await seeded(), testDB()]) {
			for (const input of [{}, { days: "all" }, { days: "all", by: "month" }, { days: "366", by: "week" }]) {
				const t = await pageviewsTrend(db, input);
				expect(PageviewsTrend.parse(t)).toEqual(t);
			}
			const top = await pageviewsTop(db, { window: "all" });
			expect(PageviewsTop.parse(top)).toEqual(top);
		}
	});
});

describe("the Worker", () => {
	test("the tools are reachable by name over GET and RPC", async () => {
		const worker = new Data({} as never, { DB: await seeded() } as Env);
		expect(await (await worker.fetch(new Request("https://d/v1/pageviews/page?path=sutro"))).json()).toMatchObject({ path: "/demo/sutro/", found: true });
		expect(await worker.call("pageviews", "top", { kind: "txt" })).toMatchObject({ through: "2026-12-11", pages: [{ path: "/txt/mega-desk/" }, { path: "/txt/an-old-draft/" }] });
		expect(await worker.call("pageviews", "trend", { days: 7 })).toMatchObject({ from: "2026-12-05", total: 9 });
		expect((await worker.fetch(new Request("https://d/v1/pageviews/top?window=1y"))).status).toBe(400);
	});
});
