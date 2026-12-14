import { afterEach, describe, expect, mock, setSystemTime, test } from "bun:test";
import { testDB } from "../db.test-helper";
import { BadInput, type Env } from "../source";
import { KEEP, local, rollup } from "./aggregate";
import { collect, MAX_PAGES, readState } from "./collect";
import { music } from "./index";
import { PAGE, toListen, type Client, type Listen } from "./listenbrainz";
import { dayPlays, scrobblerClient, type Scrobbler } from "./scrobbler";
import { musicArtist, musicDay, musicHabits, musicRecent, musicStatus, musicTop, musicTrends } from "./tools";

// The Worker entry imports cloudflare:workers, which bun doesn't have.
mock.module("cloudflare:workers", () => ({
	WorkerEntrypoint: class {
		env: unknown;
		constructor(_ctx: unknown, env: unknown) {
			this.env = env;
		}
	},
}));
const { default: Data } = await import("../index");

afterEach(() => setSystemTime());

// 2026-12-12 12:00 Pacific.
const NOW = Date.parse("2026-12-12T20:00:00Z") / 1000;
/** The tools' context: the test's clock, no scrobbler. */
const CTX = { now: NOW, scrobbler: null };
const at = (iso: string) => Date.parse(iso) / 1000;
const listen = (iso: string, artist: string, track: string, album = "LP"): Listen => ({ at: at(iso), artist, track, album });

/** A ListenBrainz that holds `all`, paged like the real one. */
function fakeLB(all: Listen[], pageSize = PAGE): Client & { listens: Listen[] } {
	const lb = {
		listens: all,
		count: async () => lb.listens.length,
		after: async (minTs: number) => {
			const page = lb.listens
				.filter((l) => l.at > minTs)
				.sort((a, b) => a.at - b.at)
				.slice(0, pageSize);
			return { listens: page, newest: page.length ? page.at(-1)!.at : null, seen: page.length, full: page.length === pageSize };
		},
	};
	return lb;
}

describe("toListen", () => {
	test("prefers MusicBrainz's artist credit", () => {
		const l = toListen({
			listened_at: 1797098514,
			track_metadata: {
				artist_name: "A Boogie Wit da Hoodie, Kodak",
				track_name: "Jungle",
				release_name: "Artist",
				mbid_mapping: { artists: [{ artist_credit_name: "A Boogie Wit da Hoodie", artist_mbid: "c17" }], recording_mbid: "r1", release_group_mbid: "g1" },
			},
		});
		expect(l).toEqual({ at: 1797098514, artist: "A Boogie Wit da Hoodie", artistId: "c17", track: "Jungle", trackId: "r1", album: "Artist", albumId: "g1" });
	});
	test("skips listens without an artist or track", () => {
		expect(toListen({ listened_at: 1, track_metadata: { artist_name: "X" } })).toBeNull();
		expect(toListen(null)).toBeNull();
	});
});

describe("rollup", () => {
	test("Pacific time decides the month and hour", () => {
		// 2026-01-01 05:00 UTC is still New Year's Eve in San Francisco.
		expect(local(at("2026-01-01T05:00:00Z"))).toEqual({ year: "2025", month: "2025-12", dow: 3, hour: 21 });
	});
	test("counts by period and kind, case-insensitively", () => {
		const r = rollup([listen("2026-12-10T20:00:00Z", "Mitski", "Nobody"), listen("2026-12-11T20:00:00Z", "mitski", "nobody")], NOW);
		const artist = r.counts.filter((c) => c.kind === "artist");
		expect(artist.map((c) => [c.period, c.plays])).toEqual([
			["all", 2],
			["2026", 2],
			["2026-12", 2],
		]);
		expect(artist[0]!.name).toBe("mitski");
		expect(r.months.get("2026-12")).toBe(2);
		expect(r.recent).toHaveLength(2);
	});
});

describe("collect", () => {
	test("first run counts everything and keeps only 30 days of plays", async () => {
		const db = testDB();
		const lb = fakeLB([
			listen("2025-06-01T20:00:00Z", "Mitski", "Nobody"),
			listen("2026-12-10T20:00:00Z", "Mitski", "Nobody"),
			listen("2026-12-11T20:00:00Z", "Big Thief", "Vampire Empire"),
		]);
		const r = await collect(db, lb, NOW);
		expect(r.status).toBe("caught-up");
		expect(r.state).toMatchObject({ counted: 3, rebuilding: false, gap: 0 });
		expect((await musicRecent(db, { window: "30d" }, CTX)).plays).toBe(2);
		expect((await musicTop(db, { period: "all" })).entries[0]).toEqual({ name: "Mitski", plays: 2 });
		expect((await musicTop(db, { period: "2025" })).entries).toEqual([{ name: "Mitski", plays: 1 }]);
	});

	test("a second run only adds what's new", async () => {
		const db = testDB();
		const lb = fakeLB([listen("2026-12-10T20:00:00Z", "Mitski", "Nobody")]);
		await collect(db, lb, NOW);
		await collect(db, lb, NOW);
		lb.listens.push(listen("2026-12-11T20:00:00Z", "Mitski", "Nobody"));
		await collect(db, lb, NOW);
		expect((await musicTop(db, { kind: "track" })).entries).toEqual([{ name: "Nobody", artist: "Mitski", plays: 2 }]);
		expect((await musicTrends(db, {})).months).toEqual([{ month: "2026-12", plays: 2, artists: 1, newArtists: 1 }]);
	});

	test("old history imported later starts a rebuild, which counts it", async () => {
		const db = testDB();
		const lb = fakeLB([listen("2026-12-10T20:00:00Z", "Mitski", "Nobody")]);
		await collect(db, lb, NOW);
		for (let d = 1; d <= 25; d++) lb.listens.push(listen(`2021-03-${String(d).padStart(2, "0")}T20:00:00Z`, "Phoebe Bridgers", "Motion Sickness"));
		expect((await collect(db, lb, NOW)).status).toBe("rebuild");
		expect((await collect(db, lb, NOW)).status).toBe("caught-up");
		expect((await musicTop(db, { period: "all" })).entries[0]).toEqual({ name: "Phoebe Bridgers", plays: 25 });
		const story = await musicArtist(db, { name: "phoebe bridgers" });
		expect(story).toMatchObject({ found: true, plays: 25, rank: 1, peakMonth: { month: "2021-03", plays: 25 }, byYear: [{ year: "2021", plays: 25 }] });
		expect((await readState(db))?.counted).toBe(26);
	});

	test("a long history takes several runs", async () => {
		const db = testDB();
		const all = Array.from({ length: MAX_PAGES * 2 + 1 }, (_, i) => ({ at: 1_600_000_000 + i * 3600, artist: `A${i % 3}`, track: "T" }));
		const lb = fakeLB(all, 1);
		expect((await collect(db, lb, NOW)).status).toBe("more");
		expect((await collect(db, lb, NOW)).status).toBe("more");
		expect((await collect(db, lb, NOW)).status).toBe("caught-up");
		expect((await musicStatus(db, CTX)).counted).toBe(all.length);
	});

	test("closed months keep their top entries; the open month keeps everything", async () => {
		const db = testDB();
		const ls: Listen[] = [];
		for (let i = 0; i < KEEP.month + 5; i++) ls.push(listen(`2026-10-15T20:${String(i).padStart(2, "0")}:00Z`, `Artist ${i}`, "T"));
		for (let i = 0; i < KEEP.month + 5; i++) ls.push(listen(`2026-12-05T20:${String(i).padStart(2, "0")}:00Z`, `Artist ${i}`, "T"));
		await collect(db, fakeLB(ls), NOW);
		const n = async (period: string) =>
			(await db.prepare("SELECT COUNT(*) AS n FROM music_counts WHERE period = ?1 AND kind = 'artist'").bind(period).first<{ n: number }>())!.n;
		expect(await n("2026-10")).toBe(KEEP.month);
		expect(await n("2026-12")).toBe(KEEP.month + 5);
		expect(await n("all")).toBe(KEEP.month + 5);
		// The month's distinct artists were counted before it was cut down.
		expect((await musicTrends(db, {})).months[0]).toMatchObject({ month: "2026-10", artists: KEEP.month + 5 });
	});

	test("without the scrobbler, LISTENBRAINZ_USER is required before anything is fetched", async () => {
		const fetched = mock(() => Promise.resolve(new Response("{}")));
		const real = globalThis.fetch;
		globalThis.fetch = fetched as unknown as typeof fetch;
		try {
			await expect(music.collect!({ DB: testDB() }, NOW)).rejects.toThrow("LISTENBRAINZ_USER is not set.");
			expect(fetched).not.toHaveBeenCalled();
		} finally {
			globalThis.fetch = real;
		}
	});
});

describe("tools", () => {
	const collected = async () => {
		const db = testDB();
		await collect(
			db,
			fakeLB([
				listen("2026-11-20T20:00:00Z", "Mitski", "Nobody"),
				listen("2026-12-10T20:00:00Z", "Mitski", "Nobody"),
				// 23:00 Pacific on the 10th: the newest listen, so `through`.
				listen("2026-12-11T07:00:00Z", "Big Thief", "Vampire Empire"),
			]),
			NOW,
		);
		return db;
	};

	test("inputs are checked", async () => {
		const db = testDB();
		await expect(musicTop(db, { kind: "genre" })).rejects.toBeInstanceOf(BadInput);
		await expect(musicTop(db, { period: "2024-13" })).rejects.toBeInstanceOf(BadInput);
		await expect(musicTop(db, { period: 2024 })).rejects.toBeInstanceOf(BadInput);
		for (const limit of [0, "-1", "1.5", "lots"]) await expect(musicTop(db, { limit })).rejects.toBeInstanceOf(BadInput);
		expect((await musicTop(db, { limit: "99" })).kind).toBe("artist");
		await expect(musicTrends(db, { months: "0" })).rejects.toBeInstanceOf(BadInput);
		await expect(musicRecent(db, { window: "1y" }, CTX)).rejects.toBeInstanceOf(BadInput);
		await expect(musicArtist(db, { name: "" })).rejects.toBeInstanceOf(BadInput);
		for (const date of [undefined, "2026-12", "2026-13-40", 20261212]) await expect(musicDay(db, { date }, CTX)).rejects.toBeInstanceOf(BadInput);
		// Today (Pacific) and later are refused.
		for (const date of ["2026-12-12", "2026-12-13"]) await expect(musicDay(db, { date }, CTX)).rejects.toThrow("past day");
		await expect(musicDay(db, { date: "2026-12-11" }, CTX)).rejects.toThrow("day needs the scrobbler");
	});

	test("recent: the window runs `from` its first day `through` the newest listen's", async () => {
		const db = await collected();
		expect(await musicRecent(db, {}, CTX)).toMatchObject({ window: "7d", from: "2026-12-05", through: "2026-12-10", plays: 2 });
		expect(await musicRecent(db, { window: "30d" }, CTX)).toMatchObject({ from: "2026-11-12", plays: 3, topArtists: [{ name: "Mitski", plays: 2 }, { name: "Big Thief", plays: 1 }] });
	});

	test("artist: a miss is found: false with the artists it might mean", async () => {
		const db = await collected();
		expect(await musicArtist(db, { name: "mitski" })).toMatchObject({ name: "Mitski", found: true, through: "2026-12-10", plays: 2, rank: 1 });
		expect(await musicArtist(db, { name: "thief" })).toEqual({ name: "thief", found: false, through: "2026-12-10", candidates: ["Big Thief"] });
		expect(await musicArtist(db, { name: "Nobody Here" })).toEqual({ name: "Nobody Here", found: false, through: "2026-12-10", candidates: [] });
	});

	test("habits", async () => {
		const db = testDB();
		// 23:00 and 01:00 Pacific on a Friday night.
		await collect(db, fakeLB([listen("2026-12-12T07:00:00Z", "A", "T"), listen("2026-12-12T09:00:00Z", "B", "T")]), NOW);
		expect(await musicHabits(db)).toMatchObject({ plays: 2, percent: { lateNight: 100 }, byDay: { Friday: 1, Saturday: 1 } });
	});

	test("the clock is ctx.now, not the system's", async () => {
		const db = await collected();
		setSystemTime(new Date("2030-01-01T00:00:00Z"));
		expect(await musicRecent(db, {}, CTX)).toMatchObject({ from: "2026-12-05", plays: 2 });
	});

	test("an empty DB answers with the same keys, through null", async () => {
		const [db, empty] = [await collected(), testDB()];
		const keys = (o: object) => Object.keys(o).sort();
		for (const [name, tool] of [
			["recent", (d: typeof db) => musicRecent(d, {}, CTX)],
			["top", (d: typeof db) => musicTop(d, {})],
			["trends", (d: typeof db) => musicTrends(d, {})],
			["habits", (d: typeof db) => musicHabits(d)],
			["artist miss", (d: typeof db) => musicArtist(d, { name: "nobody" })],
		] as const) {
			const [full, none] = [await tool(db), await tool(empty)];
			expect(keys(none), name).toEqual(keys(full));
			expect(none, name).toMatchObject({ through: null });
		}
		expect(await musicRecent(empty, {}, CTX)).toEqual({ window: "7d", from: null, through: null, plays: 0, topArtists: [], topTracks: [] });
		expect(await musicHabits(empty)).toMatchObject({ plays: 0, busiestHour: null, busiestDay: null, percent: { morning: 0 }, byDay: { Monday: 0 } });
		expect(await musicStatus(empty, CTX)).toEqual({ counted: 0, latestListen: null, rebuilding: false, lastRun: null, source: "listenbrainz" });
	});
});

describe("scrobbler", () => {
	const play = (iso: string, artist: string, track: string) => ({ played_at: Date.parse(iso), artists: [{ name: artist }], track, album: "LP" });
	const fake = (plays: ReturnType<typeof play>[], size = 1000): Scrobbler => ({
		async plays(afterSec, limit) {
			// Like the real one: after is a second, so the cursor's own second comes back.
			const page = plays.filter((p) => p.played_at >= afterSec * 1000).slice(0, Math.min(limit, size));
			const last = page.at(-1);
			return { plays: page, next: page.length === Math.min(limit, size) && last ? Math.floor(last.played_at / 1000) : null };
		},
		count: async () => ({ count: plays.length }),
		status: async () => ({ needs_reconnect: false }),
	});
	test("counts each play once across runs", async () => {
		const db = testDB();
		const plays = [play("2026-12-12T20:30:00.400Z", "Olivia Dean", "Dive"), play("2026-12-12T20:34:00.900Z", "Olivia Dean", "Man I Need")];
		const s = fake(plays);
		await collect(db, scrobblerClient(s), NOW);
		await collect(db, scrobblerClient(s), NOW);
		plays.push(play("2026-12-12T20:38:00.100Z", "Lorde", "Supercut"));
		await collect(db, scrobblerClient(s), NOW);
		expect((await musicTop(db, { period: "all" })).entries).toEqual([
			{ name: "Olivia Dean", plays: 2 },
			{ name: "Lorde", plays: 1 },
		]);
		expect((await readState(db))?.counted).toBe(3);
	});
	test("a past day's plays, Pacific time, to the hour", async () => {
		const s = fake([
			play("2026-12-11T07:59:00Z", "A", "before midnight"),
			play("2026-12-11T08:01:00Z", "B", "after midnight"),
			play("2026-12-12T07:59:00Z", "C", "last of the day"),
			play("2026-12-12T08:01:00Z", "D", "next day"),
		], 1);
		expect((await dayPlays(s, "2026-12-11")).map((p) => p.track)).toEqual(["after midnight", "last of the day"]);
		expect(await musicDay(testDB(), { date: "2026-12-11" }, { now: NOW, scrobbler: s })).toEqual({
			date: "2026-12-11",
			plays: 2,
			tracks: [
				{ at: "2026-12-11T08:00:00.000Z", artist: "B", track: "after midnight" },
				{ at: "2026-12-12T07:00:00.000Z", artist: "C", track: "last of the day" },
			],
		});
	});
	test("a DST day runs midnight to midnight: 25 hours when the clocks fall back", async () => {
		const s = fake([
			play("2026-11-01T07:01:00Z", "A", "first (00:01 PDT)"),
			play("2026-11-02T07:30:00Z", "B", "last (23:30 PST)"),
			play("2026-11-02T08:01:00Z", "C", "next day"),
		], 1);
		expect((await dayPlays(s, "2026-11-01")).map((p) => p.track)).toEqual(["first (00:01 PDT)", "last (23:30 PST)"]);
	});
	test("status names the scrobbler and only its health", async () => {
		const s = { ...fake([]), status: async () => ({ needs_reconnect: true, reconnect_by: "2027-01-01", gaps_30d: 2, refresh_token: "secret" }) };
		const out = await musicStatus(testDB(), { now: NOW, scrobbler: s });
		expect(out).toMatchObject({ source: "scrobbler", scrobbler: { needsReconnect: true, reconnectBy: "2027-01-01", gaps30d: 2 } });
		expect(JSON.stringify(out)).not.toContain("secret");
	});
});

describe("the Worker", () => {
	test("the tools are reachable by name over GET and RPC", async () => {
		const db = testDB();
		await collect(db, fakeLB([listen("2026-12-10T20:00:00Z", "Mitski", "Nobody")]), NOW);
		setSystemTime(new Date(NOW * 1000));
		const worker = new Data({} as never, { DB: db } as Env);
		expect(await (await worker.fetch(new Request("https://d/v1/music/recent?window=30d"))).json()).toEqual(await musicRecent(db, { window: "30d" }, CTX));
		expect(await worker.call("music", "top", { kind: "track" })).toEqual(await musicTop(db, { kind: "track" }));
		expect(await worker.call("music", "status")).toMatchObject({ counted: 1, source: "listenbrainz" });
		expect((await worker.fetch(new Request("https://d/v1/music/top?limit=nope"))).status).toBe(400);
		expect((await worker.fetch(new Request("https://d/v1/music/day?date=2026-12-12"))).status).toBe(400);
	});
});
