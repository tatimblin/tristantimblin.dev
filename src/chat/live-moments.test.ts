import { describe, expect, test } from "bun:test";
import { liveMoments, readMoments } from "./live-moments";

const BODY = { kind: "body", v: 1, text: "gym", data: { name: "hevy", title: "gym · today", groups: [{ group: "quadriceps", level: 1 }] } };
const LIFT = { kind: "workout", key: "workout:a", at: 5, leftMs: 60_000, widget: BODY };

/** A socket that only listens, driven by the test. */
function fakeSocket() {
	const on: Record<string, ((e: { data?: string }) => void)[]> = {};
	const ws = {
		addEventListener: (t: string, fn: (e: { data?: string }) => void) => (on[t] ??= []).push(fn),
		close: () => on.close?.forEach((f) => f({})),
		send: (data: unknown) => on.message?.forEach((f) => f({ data: JSON.stringify(data) })),
	};
	return ws;
}

describe("readMoments", () => {
	test("a known kind with a card that fits: its widget event, over in its time left", () => {
		const [m] = readMoments({ moments: [LIFT] }, 1_000);
		expect(m).toMatchObject({ kind: "workout", key: "workout:a", at: 5, until: 61_000, widget: { type: "widget", kind: "body", status: "ready" } });
	});
	test("an unknown kind, a missing field or no list: left out", () => {
		expect(readMoments({ moments: [{ ...LIFT, kind: "later" }, { ...LIFT, leftMs: "1" }, { ...LIFT, widget: null }] }, 0)).toEqual([]);
		expect(readMoments({}, 0)).toEqual([]);
		expect(readMoments(null, 0)).toEqual([]);
	});
});

const STAT = { kind: "stat", v: 1, text: "release", data: { name: "github", title: "GitHub · new release", display: "v0.1.6", unit: "dotgrid", caption: "released just now" } };
const release = (key: string, at: number) => ({ kind: "release", key, at, leftMs: 60_000, widget: STAT });

describe("liveMoments", () => {
	test("a newer release replaces the older one; other kinds stay", () => {
		const ws = fakeSocket();
		const feed = liveMoments({ url: "wss://w/live", signal: new AbortController().signal, now: () => 0, connect: () => ws as unknown as WebSocket });
		feed.open();
		ws.send({ moments: [LIFT, release("release:a@v1", 1)] });
		ws.send({ moments: [release("release:b@v2", 2)] });
		expect(feed.alive().map((m) => m.key)).toEqual(["workout:a", "release:b@v2"]);
	});

	test("opened: settled once it answers; alive until its time is up", () => {
		let t = 0;
		const ws = fakeSocket();
		const feed = liveMoments({ url: "wss://w/live", signal: new AbortController().signal, now: () => t, connect: () => ws as unknown as WebSocket });
		expect(feed.settled()).toBe(false);
		feed.open();
		ws.send({ moments: [] });
		expect(feed.settled()).toBe(true);
		ws.send({ moments: [LIFT] });
		expect(feed.alive().map((m) => m.key)).toEqual(["workout:a"]);
		t = 60_000;
		expect(feed.alive()).toEqual([]);
	});
	test("no URL: settled, nothing opened", () => {
		const feed = liveMoments({ url: null, signal: new AbortController().signal, connect: () => { throw new Error("opened"); } });
		feed.open();
		expect(feed.settled()).toBe(true);
		expect(feed.alive()).toEqual([]);
	});
});
