import { afterEach, describe, expect, mock, setSystemTime, test } from "bun:test";
import { History, Moments, StatsResult, Wrapped } from "@whois/domain/music";
import { testDB } from "../db.test-helper";
import { BadInput, type Env } from "../source";
import { HISTORY_TIMEOUT_MS, musicHistory, musicMoments, musicStats, musicWrapped, periodOf } from "./history";
import type { Scrobbler } from "./scrobbler";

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

afterEach(() => setSystemTime());

// 2026-12-15 12:00 Pacific.
const NOW = Date.parse("2026-12-15T20:00:00Z") / 1000;

const WRAPPED = {
	year: 2026,
	from: "2026-12-12",
	through: "2026-12-15",
	complete: false,
	since: "2026-12-12",
	minutes: 1312,
	plays: 412,
	artists: 96,
	new_artists: 96,
	top_artists: [{ name: "Mitski", plays: 40, minutes: 120 }],
	top_tracks: [{ name: "Nobody", artist: "Mitski", plays: 9, minutes: 29 }],
	top_album: { name: "Be the Cowboy", artist: "Mitski", plays: 22, minutes: 61 },
	late_night_share: 0.18,
	peak_hour: 23,
};
const STATS = { metric: "top", kind: "track", from: "2025-01-01", to: "2025-12-31", complete: false, since: "2026-12-12", rows: [] };
const MOMENTS = {
	year: 2026,
	from: "2026-12-12",
	to: "2026-12-15",
	complete: false,
	discoveries: [{ name: "Mitski", plays: 40, minutes: 120, first_day: "2026-12-12" }],
	late_night: { share: 0.18, peak_hour: 23, hours: Array.from({ length: 24 }, () => 1) },
};
const HISTORY = { since: "2026-12-12", track: { plays: 42, first_day: "2021-03-02", last_day: "2026-12-15" }, artist: { plays: 400, first_day: "2019-01-01", rank_year: 3, year: 2026 } };

const IMAGES = [{ url: "https://i.scdn.co/image/a", width: 300, height: 300 }];

/** A scrobbler with the history RPC, each call recorded. */
function fake(over: Partial<Scrobbler> = {}): Scrobbler & { calls: [string, unknown][] } {
	const calls: [string, unknown][] = [];
	const rec = (name: string, answer: unknown) => async (arg: unknown) => {
		calls.push([name, arg]);
		return answer;
	};
	return {
		calls,
		plays: async () => ({ plays: [], next: null }),
		count: async () => ({ count: 0 }),
		status: async () => ({}),
		wrapped: rec("wrapped", { ...WRAPPED, extra_field: 1 }),
		stats: rec("stats", STATS),
		moments: rec("moments", MOMENTS),
		history: rec("history", HISTORY),
		...over,
	} as Scrobbler & { calls: [string, unknown][] };
}
const ctx = (s: Scrobbler | null) => ({ now: NOW, scrobbler: s });

/** The fake as a service binding presents it: each method a stub whose own
 *  properties (call, apply, bind…) are remote too, so a method taken off the
 *  binding and invoked through `.call` reaches the receiver as a method
 *  named "call", which it doesn't implement. */
function rpcStub(s: Scrobbler): Scrobbler {
	return new Proxy(s, {
		get(target, name) {
			const m = Reflect.get(target, name);
			if (typeof m !== "function") return m;
			return new Proxy(m, {
				get(_, prop) {
					return () => Promise.reject(new Error(`The RPC receiver does not implement the method "${String(name)}.${String(prop)}".`));
				},
			});
		},
	});
}

describe("history tools", () => {
	test("pass the contract's shapes through, checked both ways", async () => {
		const s = fake();
		expect(await musicWrapped({ year: 2026 }, ctx(s))).toEqual(WRAPPED);
		expect(await musicStats({ metric: "top", kind: "track", period: { year: 2025 }, limit: 5 }, ctx(s))).toEqual(StatsResult.parse(STATS));
		expect(await musicMoments({ kinds: ["discoveries", "late_night"] }, ctx(s))).toEqual(Moments.parse(MOMENTS));
		expect(await musicHistory({ track: "Nobody", artist: "Mitski" }, ctx(s))).toEqual(History.parse(HISTORY));
		expect(s.calls).toEqual([
			["wrapped", 2026],
			["stats", { metric: "top", kind: "track", period: { year: 2025 }, limit: 5 }],
			["moments", { kinds: ["discoveries", "late_night"] }],
			["history", { track: "Nobody", artist: "Mitski" }],
		]);
	});
	test("the contract's schemas take the answers", () => {
		expect(Wrapped.parse(WRAPPED)).toEqual(WRAPPED);
		expect(History.parse({ since: null, track: null, artist: null })).toEqual({ since: null, track: null, artist: null });
		// An older scrobbler, before since: still valid.
		const { since: _, ...older } = WRAPPED;
		expect(Wrapped.parse(older)).toEqual(older);
	});
	test("art and links pass through; malformed ones are dropped, never the answer", async () => {
		const row = { name: "Mitski", plays: 3, minutes: 9 };
		const art = { artist_images: IMAGES, url: "https://open.spotify.com/artist/a" };
		const top = (extra: object) => musicStats({ metric: "top", kind: "artist", period: { year: 2026 } }, ctx(fake({ stats: async () => ({ ...STATS, kind: "artist", rows: [{ ...row, ...extra }] }) })));
		expect((await top(art)).rows).toEqual([{ ...row, ...art }]);
		expect((await top({ artist_images: "x", album_images: [{ url: 1 }], url: 7 })).rows).toMatchObject([row]);
		expect(JSON.parse(JSON.stringify((await top({ artist_images: "x", url: 7 })).rows))).toEqual([row]);
	});
	test("GET's strings become the contract's inputs", async () => {
		const s = fake();
		await musicWrapped({}, ctx(s));
		await musicStats({ metric: "count", kind: "total", period: "2026-03" }, ctx(s));
		await musicStats({ metric: "first", kind: "artist", period: "all", artist: "The Shins" }, ctx(s));
		await musicStats({ metric: "top", kind: "artist", period: "2026-01-01..2026-02-01", limit: "3" }, ctx(s));
		await musicMoments({ year: "2025", kinds: "streaks,obsession", limit: "2" }, ctx(s));
		expect(s.calls.map((c) => c[1])).toEqual([
			2026,
			{ metric: "count", kind: "total", period: { month: "2026-03" } },
			{ metric: "first", kind: "artist", period: "all", artist: "The Shins" },
			{ metric: "top", kind: "artist", period: { from: "2026-01-01", to: "2026-02-01" }, limit: 3 },
			{ year: 2025, kinds: ["streaks", "obsession"], limit: 2 },
		]);
		expect(periodOf("2025")).toEqual({ year: 2025 });
	});
	test("refuses a bad input before the scrobbler sees it", async () => {
		const s = fake();
		for (const bad of [
			() => musicWrapped({ year: 1999 }, ctx(s)),
			() => musicStats({ metric: "top", kind: "total", period: "all" }, ctx(s)),
			() => musicStats({ metric: "sum", kind: "track" }, ctx(s)),
			() => musicStats({ metric: "top", kind: "track", period: "last year" }, ctx(s)),
			() => musicStats({ metric: "top", kind: "track", limit: 21 }, ctx(s)),
			() => musicMoments({ kinds: "naps" }, ctx(s)),
			() => musicHistory({ artist: "Mitski" }, ctx(s)),
			() => musicHistory({ track: "Nobody" }, ctx(s)),
		])
			await expect(bad()).rejects.toBeInstanceOf(BadInput);
		expect(s.calls).toEqual([]);
	});
	test("call the binding's methods directly, as a service binding needs", async () => {
		const s = fake();
		const stub = rpcStub(s);
		expect(await musicWrapped({ year: 2026 }, ctx(stub))).toEqual(WRAPPED);
		await musicStats({ metric: "top", kind: "artist", period: "2026-11" }, ctx(stub));
		await musicMoments({}, ctx(stub));
		await musicHistory({ artist: "Mitski", track: "Nobody" }, ctx(stub));
		expect(s.calls.map(([n]) => n)).toEqual(["wrapped", "stats", "moments", "history"]);
	});
	test("a scrobbler without the method is no tool; its TypeError is BadInput", async () => {
		await expect(musicWrapped({ year: 2026 }, ctx(fake({ wrapped: undefined })))).rejects.toThrow("no tool music.wrapped");
		const rpcMissing = fake({ moments: async () => Promise.reject(new Error('The RPC receiver does not implement the method "moments".')) });
		await expect(musicMoments({}, ctx(rpcMissing))).rejects.toThrow("no tool music.moments");
		const refused = fake({ stats: async () => Promise.reject(new TypeError("year must be 2000–2100")) });
		const e = await musicStats({ metric: "top", kind: "track" }, ctx(refused)).catch((x) => x);
		expect(e).toBeInstanceOf(BadInput);
		expect(e.message).toBe("year must be 2000–2100");
		await expect(musicWrapped({}, ctx(null))).rejects.toThrow("SCROBBLER");
	});
	test("an answer that isn't the contract's shape is an error, not a pass-through", async () => {
		const s = fake({ wrapped: async () => ({ ...WRAPPED, plays: -1 }) });
		const e = await musicWrapped({}, ctx(s)).catch((x) => x);
		expect(e).not.toBeInstanceOf(BadInput);
	});
	test("gives up after the timeout", async () => {
		const realSetTimeout = globalThis.setTimeout;
		globalThis.setTimeout = ((fn: () => void, ms: number) => realSetTimeout(fn, ms === HISTORY_TIMEOUT_MS ? 1 : ms)) as typeof setTimeout;
		try {
			const s = fake({ history: () => new Promise(() => {}) });
			await expect(musicHistory({ track: "x", artist: "y" }, ctx(s))).rejects.toThrow("timed out");
		} finally {
			globalThis.setTimeout = realSetTimeout;
		}
	});
});

describe("the Worker", () => {
	test("the history tools by name over GET and RPC", async () => {
		setSystemTime(new Date(NOW * 1000));
		const worker = new Data({} as never, { DB: testDB(), SCROBBLER: fake() } as Env);
		expect(await worker.call("music", "wrapped", { year: 2026 })).toEqual(WRAPPED);
		expect(await (await worker.fetch(new Request("https://d/v1/music/wrapped?year=2026"))).json()).toEqual(WRAPPED);
		expect(await (await worker.fetch(new Request("https://d/v1/music/stats?metric=top&kind=track&period=2025"))).json()).toEqual(StatsResult.parse(STATS));
		expect(await worker.call("music", "moments", { kinds: ["discoveries"] })).toEqual(Moments.parse(MOMENTS));
		expect(await worker.call("music", "history", { track_id: "4uLU6hMCjMI75M1A2tKUQC", artist: "Mitski" })).toEqual(History.parse(HISTORY));
		expect((await worker.fetch(new Request("https://d/v1/music/wrapped?year=1999"))).status).toBe(400);
		const old = new Data({} as never, { DB: testDB(), SCROBBLER: fake({ stats: undefined }) } as Env);
		const res = await old.fetch(new Request("https://d/v1/music/stats?metric=top&kind=track"));
		expect(res.status).toBe(400);
		expect(await res.json()).toEqual({ error: "no tool music.stats" });
	});
});
