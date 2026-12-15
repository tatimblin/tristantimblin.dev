import { describe, expect, test } from "bun:test";
import type { TrackData } from "@whois/chat-protocol/cards/track";
import { FIRST_MS, QUIET_MS, unasked, WATCH_FOR, type UnaskedOptions } from "./unasked";

const DIVE: TrackData = { name: "spotify", title: "spotify · now playing", track: "Dive", artists: "Olivia Dean", playing: true };

/** A page on a fake clock with a fake live-track.ts: sleeping moves the
 *  clock; `events` run when the clock passes a time (a reading coming in,
 *  the visitor typing, a card appearing). */
function page(o: Partial<UnaskedOptions> & { events?: [number, (s: State) => void][] } = {}) {
	let t = 0;
	const events = [...(o.events ?? [])].sort((a, b) => a[0] - b[0]);
	const state: State = { posted: [], held: [], latest: null, failed: false, lastActive: 0, quiet: true, shown: false, hidden: false };
	const run = () => {
		while (events.length && events[0]![0] <= t) events.shift()![1](state);
	};
	const ctl = new AbortController();
	const result = unasked({
		live: { hold: (ms) => state.held.push([t, ms]), latest: () => state.latest, failed: () => state.failed },
		quiet: () => state.quiet,
		lastActive: () => state.lastActive,
		shown: () => state.shown,
		post: (d) => {
			state.posted.push(d);
			state.shown = true;
		},
		hidden: () => state.hidden,
		signal: ctl.signal,
		now: () => t,
		sleep: async (ms) => {
			await null;
			t += ms;
			run();
		},
		...o,
	});
	return { state, result, ctl, time: () => t };
}
interface State {
	posted: TrackData[];
	held: [number, number][];
	latest: TrackData | null;
	failed: boolean;
	lastActive: number;
	quiet: boolean;
	shown: boolean;
	hidden: boolean;
}

describe("the unasked now playing card", () => {
	test("something playing and a quiet visitor: posted once, QUIET_MS after the last activity", async () => {
		const p = page({ events: [[FIRST_MS + 1, (s) => (s.latest = DIVE)]] });
		expect(await p.result).toBe("posted");
		expect(p.state.posted).toEqual([DIVE]);
		// It holds the page's stream open for WATCH_FOR after FIRST_MS, and lets go once done.
		expect(p.state.held).toEqual([[FIRST_MS, WATCH_FOR], [p.time(), 0]]);
		expect(p.time()).toBeGreaterThanOrEqual(QUIET_MS);
	});
	test("typing or an answer running puts it off", async () => {
		const p = page({
			events: [
				[FIRST_MS + 1, (s) => ((s.latest = DIVE), (s.quiet = false))],
				[5_000, (s) => ((s.quiet = true), (s.lastActive = 5_000))],
			],
		});
		expect(await p.result).toBe("posted");
		expect(p.time()).toBeGreaterThanOrEqual(5_000 + QUIET_MS);
	});
	test("nothing playing: nothing posted; music that starts later comes through", async () => {
		const p = page({
			events: [
				[FIRST_MS + 1, (s) => (s.latest = { ...DIVE, playing: false })],
				[10 * 60_000, (s) => (s.latest = { ...DIVE, track: "Supercut" })],
			],
		});
		expect(await p.result).toBe("posted");
		expect(p.state.posted[0]!.track).toBe("Supercut");
		expect(p.time()).toBeGreaterThanOrEqual(10 * 60_000);
	});
	test("a pause before the quiet moment: not posted", async () => {
		const p = page({
			events: [
				[FIRST_MS + 1, (s) => (s.latest = DIVE)],
				[1_000, (s) => (s.latest = { ...DIVE, playing: false })],
			],
		});
		expect(await p.result).toBe("timed-out");
		expect(p.state.posted).toHaveLength(0);
		expect(p.time()).toBeGreaterThan(WATCH_FOR);
	});
	test("a hidden tab: not posted until it's back in view", async () => {
		const p = page({
			events: [
				[FIRST_MS + 1, (s) => ((s.latest = DIVE), (s.hidden = true))],
				[70_000, (s) => (s.hidden = false)],
			],
		});
		expect(await p.result).toBe("posted");
		expect(p.time()).toBeGreaterThanOrEqual(70_000);
	});
	test("a stream that doesn't answer in time: nothing posted, it stops", async () => {
		const p = page({ events: [[9_000, (s) => (s.failed = true)]] });
		expect(await p.result).toBe("no-answer");
		expect(p.state.posted).toHaveLength(0);
		expect(p.state.held.at(-1)![1]).toBe(0);
	});
	test("a card already on the page: it stops, posting nothing", async () => {
		const p = page({ events: [[FIRST_MS + 1, (s) => ((s.latest = DIVE), (s.shown = true))]] });
		expect(await p.result).toBe("shown");
		expect(p.state.posted).toHaveLength(0);
	});
	test("the page going: it stops", async () => {
		const p = page();
		p.ctl.abort();
		expect(await p.result).toBe("stopped");
	});
});
