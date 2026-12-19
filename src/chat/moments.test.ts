import { describe, expect, test } from "bun:test";
import { FIRST_MS, QUIET_MS, SETTLE_MS, moments, pick, type Moment, type MomentsOptions } from "./moments";

const TRACK: Moment = { kind: "track", key: "track", at: 0 };
const LIFT: Moment = { kind: "workout", key: "workout:a", at: 100 };
const LIFT2: Moment = { kind: "workout", key: "workout:b", at: 200 };
const RELEASE: Moment = { kind: "release", key: "release:tatimblin/dotgrid@v0.1.6", at: 300 };

/** A page on a fake clock: sleeping moves the clock; `events` run when the
 *  clock passes a time (a moment coming or going, the visitor typing). */
function page(o: Partial<MomentsOptions<Moment>> & { events?: [number, (s: State) => void][] } = {}) {
	let t = 0;
	const events = [...(o.events ?? [])].sort((a, b) => a[0] - b[0]);
	const state: State = { posted: [], opened: [], alive: [], settled: false, lastActive: 0, quiet: true, hidden: false };
	const run = () => {
		while (events.length && events[0]![0] <= t) events.shift()![1](state);
	};
	const ctl = new AbortController();
	const result = moments({
		open: () => state.opened.push(t),
		alive: () => state.alive,
		settled: () => state.settled,
		quiet: () => state.quiet,
		lastActive: () => state.lastActive,
		post: (m) => state.posted.push([t, m.key]),
		hidden: () => state.hidden,
		signal: ctl.signal,
		now: () => t,
		sleep: async (ms) => {
			await null;
			t += ms;
			run();
			if (t > 2 * 60 * 60_000) ctl.abort();
		},
		...o,
	});
	return { state, result, ctl, time: () => t };
}
interface State {
	posted: [number, string][];
	opened: number[];
	alive: Moment[];
	settled: boolean;
	lastActive: number;
	quiet: boolean;
	hidden: boolean;
}
const keys = (s: State) => s.posted.map(([, k]) => k);

describe("pick: which moment posts", () => {
	test("nothing alive, or everything posted: none", () => {
		expect(pick([], [])).toBeNull();
		expect(pick([TRACK], ["track"])).toBeNull();
	});
	test("the highest rank first; the newest among equals", () => {
		expect(pick([TRACK, LIFT], [])).toBe(LIFT);
		expect(pick([LIFT, LIFT2], [])).toBe(LIFT2);
	});
	test("over a lower or equal rank still alive: posted", () => {
		expect(pick([TRACK, LIFT], ["track"])).toBe(LIFT);
		expect(pick([LIFT, LIFT2], ["workout:a"])).toBe(LIFT2);
	});
	test("under a higher rank still alive: it waits; once that's over, it posts", () => {
		expect(pick([TRACK, LIFT], ["workout:a"])).toBeNull();
		expect(pick([TRACK], ["workout:a"])).toBe(TRACK);
	});
	test("a release: over music, under a workout", () => {
		expect(pick([TRACK, RELEASE], [])).toBe(RELEASE);
		expect(pick([TRACK, RELEASE], ["track"])).toBe(RELEASE);
		expect(pick([RELEASE, LIFT], [])).toBe(LIFT);
		expect(pick([RELEASE, LIFT], ["workout:a"])).toBeNull();
		expect(pick([TRACK, RELEASE], [RELEASE.key])).toBeNull();
	});
	test("an unknown kind ranks below them all", () => {
		expect(pick([{ kind: "later", key: "x", at: 9 }, TRACK], [])).toBe(TRACK);
	});
});

describe("the unasked moments", () => {
	test("something alive and a quiet visitor: posted once, QUIET_MS after the last activity", async () => {
		const p = page({ events: [[FIRST_MS + 1, (s) => ((s.alive = [TRACK]), (s.settled = true))]] });
		await p.result;
		expect(p.state.opened).toEqual([FIRST_MS]);
		expect(keys(p.state)).toEqual(["track"]);
		expect(p.state.posted[0]![0]).toBeGreaterThanOrEqual(QUIET_MS);
	});
	test("typing or an answer running puts it off", async () => {
		const p = page({
			events: [
				[FIRST_MS + 1, (s) => ((s.alive = [TRACK]), (s.settled = true), (s.quiet = false))],
				[5_000, (s) => ((s.quiet = true), (s.lastActive = 5_000))],
			],
		});
		await p.result;
		expect(p.state.posted[0]![0]).toBeGreaterThanOrEqual(5_000 + QUIET_MS);
	});
	test("a hidden tab: not posted until it's back in view", async () => {
		const p = page({
			events: [
				[FIRST_MS + 1, (s) => ((s.alive = [TRACK]), (s.settled = true), (s.hidden = true))],
				[70_000, (s) => (s.hidden = false)],
			],
		});
		await p.result;
		expect(p.state.posted[0]![0]).toBeGreaterThanOrEqual(70_000);
	});
	test("over before the quiet moment: not posted", async () => {
		const p = page({
			events: [
				[FIRST_MS + 1, (s) => ((s.alive = [TRACK]), (s.settled = true))],
				[1_000, (s) => (s.alive = [])],
			],
		});
		await p.result;
		expect(p.state.posted).toHaveLength(0);
	});
	test("on load, the top one only, once the feeds have all answered", async () => {
		const p = page({
			events: [
				[FIRST_MS + 1, (s) => (s.alive = [TRACK])],
				[FIRST_MS + 1_000, (s) => ((s.alive = [TRACK, LIFT]), (s.settled = true))],
			],
		});
		await p.result;
		expect(keys(p.state)).toEqual(["workout:a"]);
	});
	test("a feed that never answers holds the first post SETTLE_MS at most", async () => {
		const p = page({ lastActive: () => -QUIET_MS, events: [[FIRST_MS + 1, (s) => (s.alive = [TRACK])]] });
		await p.result;
		expect(p.state.posted[0]![0]).toBeGreaterThanOrEqual(FIRST_MS + SETTLE_MS);
		expect(p.state.posted[0]![0]).toBeLessThan(FIRST_MS + SETTLE_MS + 500);
	});
	test("mid-visit, a higher one posts below the one showing", async () => {
		const p = page({
			events: [
				[FIRST_MS + 1, (s) => ((s.alive = [TRACK]), (s.settled = true))],
				[10 * 60_000, (s) => (s.alive = [TRACK, LIFT])],
			],
		});
		await p.result;
		expect(keys(p.state)).toEqual(["track", "workout:a"]);
		expect(p.state.posted[1]![0]).toBeGreaterThanOrEqual(10 * 60_000);
	});
	test("an equal one, newer, posts below too", async () => {
		const p = page({
			events: [
				[FIRST_MS + 1, (s) => ((s.alive = [LIFT]), (s.settled = true))],
				[10 * 60_000, (s) => (s.alive = [LIFT, LIFT2])],
			],
		});
		await p.result;
		expect(keys(p.state)).toEqual(["workout:a", "workout:b"]);
	});
	test("a lower one waits for the higher to be over, and posts if it's still alive", async () => {
		const p = page({
			events: [
				[FIRST_MS + 1, (s) => ((s.alive = [LIFT]), (s.settled = true))],
				[5 * 60_000, (s) => (s.alive = [LIFT, TRACK])],
				[30 * 60_000, (s) => (s.alive = [TRACK])],
			],
		});
		await p.result;
		expect(keys(p.state)).toEqual(["workout:a", "track"]);
		expect(p.state.posted[1]![0]).toBeGreaterThanOrEqual(30 * 60_000);
	});
	test("once a page: over and back again, it isn't posted again", async () => {
		const p = page({
			events: [
				[FIRST_MS + 1, (s) => ((s.alive = [TRACK]), (s.settled = true))],
				[60_000, (s) => (s.alive = [])],
				[90_000, (s) => (s.alive = [TRACK])],
			],
		});
		await p.result;
		expect(keys(p.state)).toEqual(["track"]);
	});
	test("the page going: it stops, before opening anything if it's early", async () => {
		const p = page();
		p.ctl.abort();
		await p.result;
		expect(p.state.opened).toEqual([]);
	});
});
