import { describe, expect, test } from "bun:test";
import { REGISTRY } from ".";
import { ungrounded } from "../ai/grounding";
import { memoryLoader, type Load } from "../core/source";
import { dataStub, MUSIC_SINCE, stubLive, testLoader } from "../../test-support/data-stub";
import { partOf } from "../../test-support/cards";
import { HISTORY_MS, trackHistory } from "./now-playing";

const TODAY = "2026-12-12";

/** Runs now_playing on a loader: the stand-ins' by default. */
const run = (load: Load = testLoader({ today: TODAY })) => REGISTRY.run(REGISTRY.call("now_playing", { verb: "now" }, TODAY)!, { load, today: TODAY });
/** A feed that answers `np`. */
const feed = (np: () => Promise<unknown>) => memoryLoader(() => "", { live: { spotify: np } });

/** The words are grounded in the facts and the card's own text. */
const grounded = (o: Awaited<ReturnType<typeof run>>) => ungrounded(o.text, [...o.facts, ...o.widgets.map((w) => w.text)]);

describe("now_playing", () => {
	test("playing: the track, its artist and his history with it, one track card", async () => {
		const o = await run();
		expect(o.ok).toBe(true);
		// The stand-in holds 41 plays; this one is the 42nd.
		expect(o.text).toBe("Right now I'm listening to New Slang by The Shins, my 42nd play of it.");
		expect(o.widgets).toEqual([
			{
				kind: "card",
				v: 1,
				data: {
					name: "spotify",
					title: "spotify · now playing",
					parts: [{ type: "track", source: "music", track: "New Slang", artists: "The Shins", playing: true, history: { plays: 42, firstHeard: MUSIC_SINCE, artistRank: 1, year: 2026 } }],
				},
				text: "spotify · now playing: New Slang (The Shins). 42nd play · first heard Mar 2025 · #1 artist in 2026",
			},
		]);
		expect(JSON.parse(o.content).data.history).toEqual({ plays: 42, firstHeard: MUSIC_SINCE, artistRank: 1, year: 2026 });
		expect(grounded(o)).toEqual([]);
	});
	test("the history asks by the track's Spotify id, its name and its first artist", async () => {
		const calls: { source: string; tool: string; input: Record<string, unknown> }[] = [];
		const load = memoryLoader(() => "", {
			live: { spotify: async () => ({ playing: false, track: "Dive", artists: "Olivia Dean, Guest", href: "https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC" }) },
			rpc: dataStub(TODAY, calls),
		});
		const o = await run(load);
		expect(calls.find((c) => c.tool === "history")!.input).toEqual({ track_id: "4uLU6hMCjMI75M1A2tKUQC", track: "Dive", artist: "Olivia Dean" });
		// Paused: the scrobbler already counted the last play.
		expect(o.text).toBe("Nothing's playing right now. The last thing I played was Dive by Olivia Dean, Guest, my 41st play of it.");
	});
	test("a history that starts this year counts from then, and names no first-heard day", async () => {
		const calls: string[] = [];
		const rpc = {
			call: async (_s: string, tool: string) => (calls.push(tool), { since: "2026-12-12", track: { plays: 1, first_day: "2026-12-12", last_day: TODAY }, artist: { plays: 9, first_day: "2026-12-12", rank_year: 3, year: 2026 } }),
		};
		const o = await run(memoryLoader(() => "", { live: stubLive(), rpc }));
		expect(o.text).toBe("Right now I'm listening to New Slang by The Shins, my 2nd play of it since December 12, 2026.");
		expect(partOf(o.widgets[0]!, "track")).toMatchObject({ history: { plays: 2, since: "2026-12-12", artistRank: 3, year: 2026 } });
		expect(o.widgets[0]!.text).toBe("spotify · now playing: New Slang (The Shins). 2nd play · #3 artist · since Dec 12, 2026");
		expect(grounded(o)).toEqual([]);
		// One RPC, within the budget: since comes with the history.
		expect(calls).toEqual(["history"]);
	});
	test("an older scrobbler without since: the line without a \"since\", and no second call", async () => {
		const calls: string[] = [];
		const rpc = { call: async (_s: string, tool: string) => (calls.push(tool), { track: { plays: 1, first_day: "2026-12-12", last_day: TODAY }, artist: null }) };
		const o = await run(memoryLoader(() => "", { live: stubLive(), rpc }));
		expect(o.text).toBe("Right now I'm listening to New Slang by The Shins, my 2nd play of it.");
		expect(partOf(o.widgets[0]!, "track")).toMatchObject({ history: { plays: 2, firstHeard: "2026-12-12" } });
		expect(partOf(o.widgets[0]!, "track")).not.toHaveProperty("history.since");
		expect(calls).toEqual(["history"]);
	});
	test("late, failed or never heard: the card without the line, never held up", async () => {
		const never = { call: async () => new Promise<never>(() => {}) };
		const started = Date.now();
		const late = await trackHistory({ playing: true, track: "New Slang", artists: "The Shins" }, { load: memoryLoader(() => "", { rpc: never }), today: TODAY }, 20);
		expect(late).toBeUndefined();
		expect(Date.now() - started).toBeLessThan(500);
		const failed = await run(memoryLoader(() => "", { live: stubLive(), rpc: { call: async () => Promise.reject(new Error("no tool music.history")) } }));
		expect(failed.text).toBe("Right now I'm listening to New Slang by The Shins.");
		expect(partOf(failed.widgets[0]!, "track")).not.toHaveProperty("history");
		const unheard = await run(testLoader({ today: TODAY, empty: ["music.history"] }));
		expect(partOf(unheard.widgets[0]!, "track")).not.toHaveProperty("history");
		expect(HISTORY_MS).toBe(1500);
	});
	test("paused: the last track played, with its album and link", async () => {
		const o = await run(feed(async () => ({ playing: false, track: "New Slang", artists: "The Shins", album: "Oh, Inverted World", href: "https://open.spotify.com/track/x" })));
		expect(o.text).toBe("Nothing's playing right now. The last thing I played was New Slang by The Shins.");
		expect(o.widgets[0]!.data).toEqual({
			name: "spotify",
			title: "spotify · last played",
			parts: [{ type: "track", source: "music", track: "New Slang", artists: "The Shins", album: "Oh, Inverted World", href: "https://open.spotify.com/track/x", playing: false }],
		});
		expect(grounded(o)).toEqual([]);
	});
	test("the card carries the progress, the model doesn't", async () => {
		const o = await run(feed(async () => ({ playing: true, track: "Dive", artists: "Olivia Dean", progressMs: 61000, durationMs: 183000, at: 1797000000000 })));
		expect(partOf(o.widgets[0]!, "track")).toMatchObject({ track: "Dive", playing: true, progressMs: 61000, durationMs: 183000, at: 1797000000000 });
		expect(JSON.parse(o.content).data).toEqual({ playing: true, track: "Dive", artists: "Olivia Dean" });
	});
	test("the card carries the cover, the model doesn't", async () => {
		const art = "https://i.scdn.co/image/ab67616d00001e02cover";
		const o = await run(feed(async () => ({ playing: true, track: "Dive", artists: "Olivia Dean", art })));
		expect(partOf(o.widgets[0]!, "track")).toMatchObject({ art });
		expect(JSON.parse(o.content).data.art).toBeUndefined();
	});
	test("the feed answers with no track: none, no card, and why", async () => {
		const o = await run(testLoader({ today: TODAY, empty: ["spotify"] }));
		expect(o.ok).toBe(true);
		expect(o.text).toBe("Spotify isn't showing anything I've played right now.");
		expect(o.widgets).toEqual([]);
		expect(o.facts).toEqual([]);
		expect(JSON.parse(o.content).data).toEqual({ note: "No card: the Spotify feed answered with no track." });
	});
	test("the feed doesn't answer (the load threw): it can't hear it, no card", async () => {
		const o = await run(feed(() => Promise.reject(new Error("spotify feed HTTP 503"))));
		expect(o.ok).toBe(false);
		expect(o.text).toBe("I can't hear my music right now: the Spotify feed didn't answer.");
		expect(o.widgets).toEqual([]);
	});
	test("no tool of its own: the model asks now(music), and nothing more", () => {
		expect(REGISTRY.tools(TODAY).map((t) => t.name)).not.toContain("now_playing");
		expect(REGISTRY.use("now_playing", {}, TODAY)).toBeNull();
		expect(REGISTRY.use("now", { source: "music" }, TODAY)).toEqual({ call: { name: "now_playing", input: { verb: "now" } } });
		for (const bad of [{ x: 1 }, { track: "New Slang" }]) expect(REGISTRY.call("now_playing", bad, TODAY)).toBeNull();
		expect(REGISTRY.use("now", { source: "music", track: "New Slang" }, TODAY)).toMatchObject({ error: expect.any(String) });
	});
});
