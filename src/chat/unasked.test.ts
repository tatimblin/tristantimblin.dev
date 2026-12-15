import { describe, expect, test } from "bun:test";
import { FIRST_MS, FRESH_MS, IDLE_MS, MAX_FAILURES, nowChecker, QUIET_MS, unasked, WATCH_FOR, type NowAnswer, type UnaskedOptions } from "./unasked";

const WIDGET = { kind: "track", v: 1, data: { title: "spotify · now playing", track: "Dive", playing: true }, text: "spotify · now playing: Dive" };
const PLAYING: NowAnswer = { playing: true, widget: WIDGET, text: "Right now I'm listening to Dive." };
const NOTHING: NowAnswer = { playing: false, text: "Spotify isn't showing anything I've played right now." };

/** A page on a fake clock: sleeping moves the clock; `at` runs a change
 *  when the clock passes a time (the visitor typing, a card appearing). */
function page(answers: (NowAnswer | Error)[], o: Partial<UnaskedOptions> & { events?: [number, () => void][] } = {}) {
	let t = 0;
	const events = [...(o.events ?? [])].sort((a, b) => a[0] - b[0]);
	const state = { posted: [] as NowAnswer[], checks: [] as number[], lastActive: 0, quiet: true, shown: false, hidden: false };
	const run = () => {
		while (events.length && events[0]![0] <= t) events.shift()![1]();
	};
	const ctl = new AbortController();
	const result = unasked({
		check: async () => {
			state.checks.push(t);
			const a = answers.length > 1 ? answers.shift()! : answers[0]!;
			if (a instanceof Error) throw a;
			return a;
		},
		quiet: () => state.quiet,
		lastActive: () => state.lastActive,
		shown: () => state.shown,
		post: (a) => {
			state.posted.push(a);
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
			if (ms > 10 * 60 * 60_000) throw new Error("slept forever");
			t += ms;
			run();
		},
		...o,
	});
	return { state, result, ctl, time: () => t };
}

describe("the unasked now playing card", () => {
	test("something playing and a quiet visitor: posted once, QUIET_MS after the last activity", async () => {
		const p = page([PLAYING]);
		expect(await p.result).toBe("posted");
		expect(p.state.posted).toEqual([PLAYING]);
		expect(p.state.checks).toEqual([FIRST_MS]);
		expect(p.time()).toBeGreaterThanOrEqual(QUIET_MS);
	});
	test("typing puts it off until 3 quiet seconds after the last key", async () => {
		const p = page([PLAYING], {
			events: [
				[0, () => ((p.state.quiet = false), (p.state.lastActive = 0))],
				[2_000, () => (p.state.lastActive = 2_000)],
				[4_000, () => ((p.state.lastActive = 4_000), (p.state.quiet = true))],
			],
		});
		expect(await p.result).toBe("posted");
		expect(p.time()).toBeGreaterThanOrEqual(4_000 + QUIET_MS);
		expect(p.state.posted).toHaveLength(1);
	});
	test("an answer that went stale while the visitor typed is asked again before it posts", async () => {
		// The music stopped meanwhile, then started again: nothing posts on the old answer.
		const q = page([PLAYING, NOTHING, PLAYING], { events: [[0, () => (q.state.quiet = false)], [FRESH_MS + 10_000, () => ((q.state.quiet = true), (q.state.lastActive = FRESH_MS + 10_000))]] });
		expect(await q.result).toBe("posted");
		expect(q.state.checks.length).toBe(3);
		expect(q.state.checks[1]).toBeGreaterThan(FRESH_MS);
	});
	test("nothing playing: looks again every minute, and posts when music starts", async () => {
		const p = page([NOTHING, NOTHING, NOTHING, PLAYING]);
		expect(await p.result).toBe("posted");
		expect(p.state.checks).toEqual([FIRST_MS, FIRST_MS + IDLE_MS, FIRST_MS + 2 * IDLE_MS, FIRST_MS + 3 * IDLE_MS]);
	});
	test("nothing playing for half an hour: it stops looking", async () => {
		const p = page([NOTHING]);
		expect(await p.result).toBe("timed-out");
		expect(p.state.checks.length).toBe(Math.floor((WATCH_FOR - FIRST_MS) / IDLE_MS) + 1);
		expect(p.state.posted).toEqual([]);
	});
	test("the visitor asked first: a track card on the page stops it, posting nothing", async () => {
		const p = page([NOTHING], { events: [[IDLE_MS, () => (p.state.shown = true)]] });
		expect(await p.result).toBe("shown");
		expect(p.state.posted).toEqual([]);
		// While it waits for a quiet moment, too.
		const q = page([PLAYING], { events: [[0, () => (q.state.quiet = false)], [5_000, () => (q.state.shown = true)]] });
		expect(await q.result).toBe("shown");
		expect(q.state.posted).toEqual([]);
	});
	test("a hidden tab doesn't look until it's back", async () => {
		const p = page([PLAYING], { events: [[0, () => (p.state.hidden = true)]] });
		expect(await p.result).toBe("posted");
		expect(p.state.checks[0]).toBeGreaterThanOrEqual(60_000);
	});
	test("the Worker failing: backs off, gives up after a few in a row", async () => {
		const p = page([new Error("down")]);
		expect(await p.result).toBe("gave-up");
		expect(p.state.checks.length).toBe(MAX_FAILURES);
		const q = page([new Error("down"), PLAYING]);
		expect(await q.result).toBe("posted");
	});
	test("the page going stops it", async () => {
		const ctl = new AbortController();
		ctl.abort();
		const p = page([PLAYING], { signal: ctl.signal });
		expect(await p.result).toBe("stopped");
		expect(p.state.posted).toEqual([]);
	});
});

describe("nowChecker", () => {
	const answer = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
	test("GET <base>/now, its answer checked", async () => {
		let asked = "";
		const f = (async (url: string) => ((asked = url), new Response(JSON.stringify(PLAYING)))) as unknown as typeof fetch;
		expect(await nowChecker("https://ask.example", f)(new AbortController().signal)).toEqual(PLAYING);
		expect(asked).toBe("https://ask.example/now");
	});
	test("an error status or a bad shape throws; a bad widget is dropped", async () => {
		const s = new AbortController().signal;
		await expect(nowChecker("https://a", answer(PLAYING, 503))(s)).rejects.toThrow("503");
		await expect(nowChecker("https://a", answer({ playing: "yes" }))(s)).rejects.toThrow("bad answer");
		expect(await nowChecker("https://a", answer({ ...PLAYING, widget: { kind: 1 } }))(s)).toEqual({ playing: true, text: PLAYING.text });
	});
});
