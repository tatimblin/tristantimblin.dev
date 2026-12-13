import { describe, expect, test } from "bun:test";
import { testDB } from "../db.test-helper";
import { KEEP, local, rollup } from "./aggregate";
import { collect, MAX_PAGES, readState } from "./collect";
import { PAGE, toListen, type Client, type Listen } from "./listenbrainz";
import { dayPlays, scrobblerClient, type Scrobbler } from "./scrobbler";
import { artistStory, BadInput, listeningHabits, listeningTrends, musicStatus, recentListening, topMusic } from "./tools";

// 2026-12-12 12:00 Pacific.
const NOW = Date.parse("2026-12-12T20:00:00Z") / 1000;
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
		expect((await recentListening(db, { window: "30d" }, NOW)).plays).toBe(2);
		expect((await topMusic(db, { period: "all" })).entries[0]).toEqual({ name: "Mitski", plays: 2 });
		expect((await topMusic(db, { period: "2025" })).entries).toEqual([{ name: "Mitski", plays: 1 }]);
	});

	test("a second run only adds what's new", async () => {
		const db = testDB();
		const lb = fakeLB([listen("2026-12-10T20:00:00Z", "Mitski", "Nobody")]);
		await collect(db, lb, NOW);
		await collect(db, lb, NOW);
		lb.listens.push(listen("2026-12-11T20:00:00Z", "Mitski", "Nobody"));
		await collect(db, lb, NOW);
		expect((await topMusic(db, { kind: "track" })).entries).toEqual([{ name: "Nobody", artist: "Mitski", plays: 2 }]);
		expect((await listeningTrends(db, {})).months).toEqual([{ month: "2026-12", plays: 2, artists: 1, newArtists: 1 }]);
	});

	test("old history imported later starts a rebuild, which counts it", async () => {
		const db = testDB();
		const lb = fakeLB([listen("2026-12-10T20:00:00Z", "Mitski", "Nobody")]);
		await collect(db, lb, NOW);
		for (let d = 1; d <= 25; d++) lb.listens.push(listen(`2021-03-${String(d).padStart(2, "0")}T20:00:00Z`, "Phoebe Bridgers", "Motion Sickness"));
		expect((await collect(db, lb, NOW)).status).toBe("rebuild");
		expect((await collect(db, lb, NOW)).status).toBe("caught-up");
		expect((await topMusic(db, { period: "all" })).entries[0]).toEqual({ name: "Phoebe Bridgers", plays: 25 });
		const story = await artistStory(db, { name: "phoebe bridgers" });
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
		expect((await musicStatus(db)).counted).toBe(all.length);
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
		expect((await listeningTrends(db, {})).months[0]).toMatchObject({ month: "2026-10", artists: KEEP.month + 5 });
	});
});

describe("tools", () => {
	test("check their input", async () => {
		const db = testDB();
		await expect(topMusic(db, { kind: "genre" })).rejects.toBeInstanceOf(BadInput);
		await expect(topMusic(db, { period: "2024-13" })).rejects.toBeInstanceOf(BadInput);
		await expect(topMusic(db, { limit: 0 })).rejects.toBeInstanceOf(BadInput);
		await expect(recentListening(db, { window: "1y" })).rejects.toBeInstanceOf(BadInput);
		await expect(artistStory(db, { name: "" })).rejects.toBeInstanceOf(BadInput);
		expect(await artistStory(db, { name: "Nobody Here" })).toEqual({ name: "Nobody Here", found: false });
	});
	test("habits", async () => {
		const db = testDB();
		// 23:00 and 01:00 Pacific on a Friday night.
		await collect(db, fakeLB([listen("2026-12-12T07:00:00Z", "A", "T"), listen("2026-12-12T09:00:00Z", "B", "T")]), NOW);
		expect(await listeningHabits(db)).toMatchObject({ plays: 2, percent: { lateNight: 100 }, byDay: { Friday: 1, Saturday: 1 } });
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
		expect((await topMusic(db, { period: "all" })).entries).toEqual([
			{ name: "Olivia Dean", plays: 2 },
			{ name: "Lorde", plays: 1 },
		]);
		expect((await readState(db))?.counted).toBe(3);
	});
	test("a day's plays, Pacific time", async () => {
		const s = fake([
			play("2026-12-12T07:59:00Z", "A", "before midnight"),
			play("2026-12-12T08:01:00Z", "B", "after midnight"),
			play("2026-12-13T07:59:00Z", "C", "last of the day"),
			play("2026-12-13T08:01:00Z", "D", "next day"),
		], 1);
		expect((await dayPlays(s, "2026-12-12")).map((p) => p.track)).toEqual(["after midnight", "last of the day"]);
	});
});
