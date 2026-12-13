import { describe, expect, test } from "bun:test";
import committed from "../../../src/data/pageviews.json";
import { mergeWindow } from "../../../tools/lib/ledger.mjs";
import * as lib from "../../../tools/pageviews/lib.mjs";
import { testDB } from "../db.test-helper";
import { BadInput } from "../source";
import { collect } from "./collect";
import { client, type Get } from "./goatcounter";
import { importSQL } from "./import";
import { forSite, snapshot, type Ledger } from "./site";
import { pageReads, topPages, visitorTrend } from "./tools";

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

/** What tools/pageviews/fetch.mjs writes for the same GoatCounter, from its lib. */
function viaLib(site: Site, now: number, existing: Ledger | null, slugs = SLUGS) {
	const { since, until } = lib.planWindow({ now: new Date(now * 1000), ledger: existing });
	const known = lib.knownPaths(slugs);
	const totals = new Map();
	const perPath = new Map();
	for (const chunk of lib.requestChunks(since, until, new Date(now * 1000).toISOString().slice(0, 10))) {
		lib.addTotals(totals, lib.totalStats(respond(site, "/stats/total", lib.totalQuery(chunk))));
		const seen: number[] = [];
		for (;;) {
			const { hits, more } = lib.hitsPage(respond(site, "/stats/hits", lib.hitsQuery(chunk, seen)));
			lib.addHits(perPath, hits, known);
			seen.push(...hits.map((h: { path_id: number }) => h.path_id));
			if (!more || !hits.length) break;
		}
	}
	const days = lib.trimLeadingZeros(mergeWindow(existing?.days ?? [], lib.buildDays(totals, since, until), since));
	const pathDays = mergeWindow(existing?.pathDays ?? [], lib.buildPathDays(perPath, since, until), since, (r: { date: string; path: string }) => `${r.date}\t${r.path}`);
	return { updated: until, source: "goatcounter", code: "tristantimblin", metric: "visitors", days, pathDays, paths: lib.summarise(pathDays, until) };
}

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
	test("a first run backfills from 2026-07-01, and the snapshot narrowed to the site is fetch.mjs's file", async () => {
		const db = testDB();
		const r = await collect(db, fakeGet(SITE), "tristantimblin", NOW);
		expect(r).toMatchObject({ since: "2026-07-01", until: "2026-12-11", reason: "backfill" });
		const snap = await snapshot(db);
		// Every page is kept, normalised, without events or junk.
		expect([...new Set(snap.pathDays.map((p) => p.path))].sort()).toEqual(["/", "/demo/sutro/", "/txt/an-old-draft/", "/txt/mega-desk/"]);
		expect(forSite(snap, SLUGS)).toEqual(viaLib(SITE, NOW, null) as Ledger);
		expect(forSite(snap, SLUGS).paths).toEqual({ "/demo/sutro/": { reads: 5, recent: 0 }, "/txt/mega-desk/": { reads: 10, recent: 6 } });
	});

	test("a nightly run replaces its 45 days, down as well as up, and keeps older rows", async () => {
		const db = testDB();
		await collect(db, fakeGet(SITE), "tristantimblin", NOW);
		const before = viaLib(SITE, NOW, null) as Ledger;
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
		expect(out).toEqual(viaLib(later, next, before) as Ledger);
		expect(out.days.find((d) => d.date === "2026-11-20")?.visitors).toBe(5);
		expect(out.days.find((d) => d.date === "2026-08-03")?.visitors).toBe(20);
		expect(out.pathDays.filter((p) => p.date === "2026-11-20")).toEqual([]);
		expect(out.paths["/demo/sutro/"]).toEqual({ reads: 6, recent: 1 });
		expect(out.pathDays.filter((p) => p.date === "2026-12-11")).toEqual([{ date: "2026-12-11", path: "/txt/mega-desk/", visitors: 2 }]);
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

describe("tools", () => {
	async function seeded() {
		const db = testDB();
		await collect(db, fakeGet(SITE), "tristantimblin", NOW);
		return db;
	}

	test("top pages over a window: posts and demos only, GET strings accepted", async () => {
		const db = await seeded();
		expect(await topPages(db, {})).toEqual({
			window: "30d",
			kind: "all",
			through: "2026-12-11",
			pages: [
				{ path: "/txt/mega-desk/", reads: 6 },
				{ path: "/txt/an-old-draft/", reads: 1 },
			],
		});
		expect((await topPages(db, { window: "all", kind: "demo", limit: "1" })).pages).toEqual([{ path: "/demo/sutro/", reads: 5 }]);
		expect((await topPages(db, { window: "all", limit: "50" })).pages).toHaveLength(3);
	});

	test("visitor trend by day and by week", async () => {
		const db = await seeded();
		const day = await visitorTrend(db, { days: "30" });
		expect(day).toMatchObject({ by: "day", through: "2026-12-11", total: 16 });
		expect(day.series).toHaveLength(30);
		const week = await visitorTrend(db, { days: "14", by: "week" });
		expect(week.series).toEqual([
			{ week: "2026-11-28", visitors: 0 },
			{ week: "2026-12-05", visitors: 9 },
		]);
		expect((await visitorTrend(db, { days: "9999" })).days).toBe(365);
	});

	test("one page by path or slug", async () => {
		const db = await seeded();
		const page = await pageReads(db, { path: "mega-desk" });
		expect(page).toEqual({
			path: "/txt/mega-desk/",
			found: true,
			through: "2026-12-11",
			reads: 10,
			recent: 6,
			firstRead: "2026-07-30",
			lastRead: "2026-12-11",
			byMonth: [
				{ month: "2026-07", reads: 4 },
				{ month: "2026-11", reads: 3 },
				{ month: "2026-12", reads: 3 },
			],
		});
		expect((await pageReads(db, { path: "sutro" })).path).toBe("/demo/sutro/");
		expect(await pageReads(db, { path: "/txt/nope" })).toMatchObject({ path: "/txt/nope/", found: false });
	});

	test("bad input is BadInput", async () => {
		const db = testDB();
		await expect(topPages(db, { window: "1y" })).rejects.toBeInstanceOf(BadInput);
		await expect(topPages(db, { kind: "home" })).rejects.toBeInstanceOf(BadInput);
		await expect(topPages(db, { limit: "0" })).rejects.toBeInstanceOf(BadInput);
		await expect(visitorTrend(db, { days: "abc" })).rejects.toBeInstanceOf(BadInput);
		await expect(visitorTrend(db, { by: "month" })).rejects.toBeInstanceOf(BadInput);
		await expect(pageReads(db, { path: "" })).rejects.toBeInstanceOf(BadInput);
		await expect(pageReads(db, { path: "/" })).rejects.toBeInstanceOf(BadInput);
		await expect(pageReads(db, { path: "/wp-admin/x" })).rejects.toBeInstanceOf(BadInput);
		expect(await topPages(db, {})).toMatchObject({ through: null, pages: [] });
	});
});
