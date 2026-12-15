import { describe, expect, test } from "bun:test";
import { firstEventData, fromMusicNow, parseNowPlaying, readMusicNow, readNowPlaying, spotify } from "./spotify";

const MSG = {
	track: "New Slang",
	url: "https://open.spotify.com/track/x",
	album: "Oh, Inverted World",
	artists: "The Shins",
	progress: 1000,
	duration: 231000,
	playing: true,
};

describe("parseNowPlaying", () => {
	test("reads the player's fields", () =>
		expect(parseNowPlaying(JSON.stringify(MSG))).toEqual({
			playing: true,
			track: "New Slang",
			artists: "The Shins",
			album: "Oh, Inverted World",
			url: "https://open.spotify.com/track/x",
			durationMs: 231000,
		}));
	test("progress counts only with the time it was measured", () => {
		const at = "2026-12-15T18:00:00Z";
		expect(parseNowPlaying(JSON.stringify({ ...MSG, time: at }))).toMatchObject({ progressMs: 1000, durationMs: 231000, at: Date.parse(at) });
		expect(parseNowPlaying(JSON.stringify({ ...MSG, time: "nope" }))!.progressMs).toBeUndefined();
		expect(parseNowPlaying(JSON.stringify({ ...MSG, time: at, progress: 999999 }))!.progressMs).toBe(231000);
	});
	test("artists as a list", () =>
		expect(parseNowPlaying(JSON.stringify({ ...MSG, artists: ["A", { name: "B" }] }))!.artists).toBe("A, B"));
	test("a destroyed player is not playing", () =>
		expect(parseNowPlaying(JSON.stringify({ ...MSG, destroy: true }))!.playing).toBe(false));
	test("no track, no answer", () => {
		expect(parseNowPlaying("{}")).toBeNull();
		expect(parseNowPlaying("not json")).toBeNull();
	});
	test("drops a link that isn't https", () =>
		expect(parseNowPlaying(JSON.stringify({ ...MSG, url: "javascript:alert(1)" }))!.url).toBeUndefined());
});

test("firstEventData", () => {
	expect(firstEventData("data: {\"a\":1}\n\nrest")).toBe('{"a":1}');
	expect(firstEventData("data: partial")).toBeNull();
	expect(firstEventData(": ping\n\n")).toBeNull();
});

const sse = (chunks: string[], ok = true) =>
	(async () =>
		new Response(
			new ReadableStream({
				start(c) {
					for (const s of chunks) c.enqueue(new TextEncoder().encode(s));
					c.close();
				},
			}),
			{ status: ok ? 200 : 503 },
		)) as unknown as typeof fetch;

describe("readNowPlaying", () => {
	test("first message with a track, across chunk breaks and pings", async () => {
		const body = `data: ${JSON.stringify(MSG)}\n\n`;
		const np = await readNowPlaying(sse([": ping\n\n", "data: {}\n\n", body.slice(0, 10), body.slice(10)]));
		expect(np?.track).toBe("New Slang");
	});
	test("null when the feed answers but ends with no track", async () => {
		expect(await readNowPlaying(sse([": ping\n\n", "data: {}\n\n"]))).toBeNull();
	});
	test("throws when the feed fails or never answers", async () => {
		await expect(readNowPlaying(sse([], false))).rejects.toThrow("spotify feed HTTP 503");
		const hang = ((_: string, init: RequestInit) =>
			new Promise((_r, reject) => init.signal?.addEventListener("abort", () => reject(new Error("aborted"))))) as unknown as typeof fetch;
		await expect(readNowPlaying(hang, "https://x", 20)).rejects.toThrow("aborted");
	});
});

const NOW = {
	playing: true,
	track: "Dive",
	artists: "Olivia Dean",
	album: "Messy",
	url: "https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC",
	progressMs: 61000,
	durationMs: 183000,
	at: 1797000000000,
};
const dataWith = (answer: () => Promise<unknown>) => ({ call: async (s: string, t: string) => (s === "music" && t === "now" ? answer() : Promise.reject(new Error("no tool"))) });

describe("music now (the Data Worker)", () => {
	test("its answer, cleaned like the feed's", () => {
		expect(fromMusicNow(NOW)).toEqual(NOW);
		expect(fromMusicNow({ ...NOW, track: "A\x1b[2J B", artists: "C\u202e" })).toMatchObject({ track: "A B", artists: "C" });
	});
	test("nothing ever played is null; a bad shape throws", () => {
		expect(fromMusicNow({ playing: false, track: null, artists: "", at: 1 })).toBeNull();
		expect(() => fromMusicNow({ track: "x" })).toThrow();
	});
	test("a Data Worker that doesn't answer in time throws", async () => {
		await expect(readMusicNow(dataWith(() => new Promise(() => {})), 10)).rejects.toThrow("no answer");
	});
	test("the source reads the Data Worker first and the feed only when that fails", async () => {
		const feed = sse([`data: ${JSON.stringify(MSG)}\n\n`]);
		expect(await spotify.read({ fetch: feed, data: dataWith(async () => NOW) })).toEqual(NOW);
		expect((await spotify.read({ fetch: feed, data: dataWith(async () => Promise.reject(new Error("down"))) }))?.track).toBe("New Slang");
		expect((await spotify.read({ fetch: feed }))?.track).toBe("New Slang");
		// Paused: the last track, not the feed.
		expect(await spotify.read({ fetch: feed, data: dataWith(async () => ({ ...NOW, playing: false })) })).toMatchObject({ playing: false, track: "Dive" });
	});
});
