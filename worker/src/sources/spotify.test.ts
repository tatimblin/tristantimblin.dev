import { describe, expect, test } from "bun:test";
import { firstEventData, parseNowPlaying, readNowPlaying } from "./spotify";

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
		}));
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
