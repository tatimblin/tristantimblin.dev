import { describe, expect, test } from "bun:test";
import { parse, type StreamOptions } from "@tristimb/spotify-stream-player/stream";
import type { TrackData } from "@whois/chat-protocol/cards/track";
import { TIMEOUT_MS } from "./live-track";
import { FIRST_MS, QUIET_MS, unasked, WATCH_FOR, type UnaskedOptions } from "./unasked";

const T0 = 1_797_000_000_000;
const msg = (m: Record<string, unknown> = {}) => JSON.stringify({ track: "Dive", artists: "Olivia Dean", playing: true, progress: 60_000, duration: 180_000, time: new Date(T0).toISOString(), ...m });

/** A page on a fake clock with a fake stream: sleeping moves the clock;
 *  `events` run when the clock passes a time (the stream sending a state,
 *  the visitor typing, a card appearing). */
function page(o: Partial<UnaskedOptions> & { events?: [number, (p: Page) => void][] } = {}) {
	let t = 0;
	const events = [...(o.events ?? [])].sort((a, b) => a[0] - b[0]);
	const state = { posted: [] as TrackData[], lastActive: 0, quiet: true, shown: false, hidden: false };
	const feeds: { o: StreamOptions; closed: boolean; at: number }[] = [];
	const p: Page = {
		state,
		feeds,
		send: (m = {}) => {
			const f = feeds.at(-1);
			if (f && !f.closed) f.o.onState(parse(msg(m), T0)!);
		},
	};
	const run = () => {
		while (events.length && events[0]![0] <= t) events.shift()![1](p);
		// The stream's own timeout.
		for (const f of feeds) if (!f.closed && f.o.timeoutMs !== undefined && t - f.at >= f.o.timeoutMs && !("heard" in f)) {
			f.closed = true;
			f.o.onTimeout?.();
		}
	};
	const ctl = new AbortController();
	const result = unasked({
		open: (so) => {
			const f = { o: so, closed: false, at: t };
			const onState = so.onState;
			f.o = { ...so, onState: (s) => (Object.assign(f, { heard: true }), onState(s)) };
			feeds.push(f);
			return { close: () => (f.closed = true) };
		},
		quiet: () => state.quiet,
		lastActive: () => state.lastActive,
		shown: () => state.shown,
		post: (d) => {
			state.posted.push(d);
			state.shown = true;
		},
		hidden: () => state.hidden,
		visible: async () => {
			await null;
			// Back in view a minute later.
			t += 60_000;
			state.hidden = false;
			run();
		},
		signal: ctl.signal,
		now: () => t,
		sleep: async (ms) => {
			await null;
			t += ms;
			run();
		},
		...o,
	});
	return { ...p, result, ctl, time: () => t };
}
interface Page {
	state: { posted: TrackData[]; lastActive: number; quiet: boolean; shown: boolean; hidden: boolean };
	feeds: { o: StreamOptions; closed: boolean; at: number }[];
	send: (m?: Record<string, unknown>) => void;
}

describe("the unasked now playing card", () => {
	test("something playing and a quiet visitor: posted once, QUIET_MS after the last activity, and the stream closes", async () => {
		const p = page({ events: [[FIRST_MS + 1, (p) => p.send()]] });
		expect(await p.result).toBe("posted");
		expect(p.state.posted).toHaveLength(1);
		expect(p.state.posted[0]).toMatchObject({ track: "Dive", playing: true, progressMs: 60_000, at: T0 });
		expect(p.feeds).toHaveLength(1);
		expect(p.feeds[0]!.closed).toBe(true);
		expect(p.time()).toBeGreaterThanOrEqual(QUIET_MS);
	});
	test("typing or an answer running puts it off", async () => {
		const p = page({
			events: [
				[FIRST_MS + 1, (p) => (p.send(), (p.state.quiet = false))],
				[5_000, (p) => ((p.state.quiet = true), (p.state.lastActive = 5_000))],
			],
		});
		expect(await p.result).toBe("posted");
		expect(p.time()).toBeGreaterThanOrEqual(5_000 + QUIET_MS);
	});
	test("nothing playing: nothing posted; music that starts later comes through", async () => {
		const p = page({
			events: [
				[FIRST_MS + 1, (p) => p.send({ playing: false })],
				[10 * 60_000, (p) => p.send({ track: "Supercut", artists: "Lorde" })],
			],
		});
		expect(await p.result).toBe("posted");
		expect(p.state.posted[0]!.track).toBe("Supercut");
		expect(p.time()).toBeGreaterThanOrEqual(10 * 60_000);
	});
	test("a pause before the quiet moment: not posted", async () => {
		const p = page({
			events: [
				[FIRST_MS + 1, (p) => p.send()],
				[1_000, (p) => p.send({ playing: false })],
			],
		});
		expect(await p.result).toBe("timed-out");
		expect(p.state.posted).toHaveLength(0);
		expect(p.time()).toBeGreaterThan(WATCH_FOR);
	});
	test("a stream that doesn't answer in time: nothing posted, it stops", async () => {
		const p = page();
		expect(await p.result).toBe("no-answer");
		expect(p.state.posted).toHaveLength(0);
		expect(p.time()).toBeGreaterThanOrEqual(FIRST_MS + TIMEOUT_MS);
	});
	test("a card already on the page: it stops, posting nothing", async () => {
		const p = page({ events: [[FIRST_MS + 1, (p) => (p.send(), (p.state.shown = true))]] });
		expect(await p.result).toBe("shown");
		expect(p.state.posted).toHaveLength(0);
		expect(p.feeds[0]!.closed).toBe(true);
	});
	test("a hidden tab closes the stream; back in view it opens again, with no timeout once heard", async () => {
		const p = page({
			events: [
				[FIRST_MS + 1, (p) => (p.send({ playing: false }), (p.state.hidden = true))],
				[70_000, (p) => p.send()],
			],
		});
		expect(await p.result).toBe("posted");
		expect(p.feeds).toHaveLength(2);
		expect(p.feeds[0]!.closed).toBe(true);
		expect(p.feeds[1]!.o.timeoutMs).toBeUndefined();
	});
	test("the page going: it stops", async () => {
		const p = page();
		p.ctl.abort();
		expect(await p.result).toBe("stopped");
	});
});
