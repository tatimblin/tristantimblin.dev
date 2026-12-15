import { describe, expect, test } from "bun:test";
import { REGISTRY } from ".";
import { ungrounded } from "../ai/grounding";
import { memoryLoader, type Load } from "../core/source";
import { testLoader } from "../../test-support/data-stub";

const TODAY = "2026-12-12";

/** Runs now_playing on a loader: the stand-ins' by default. */
const run = (load: Load = testLoader({ today: TODAY })) => REGISTRY.run(REGISTRY.call("now_playing", {}, TODAY)!, { load, today: TODAY });
/** A feed that answers `np`. */
const feed = (np: () => Promise<unknown>) => memoryLoader(() => "", { live: { spotify: np } });

/** The words are grounded in the facts and the card's own text. */
const grounded = (o: Awaited<ReturnType<typeof run>>) => ungrounded(o.text, [...o.facts, ...o.widgets.map((w) => w.text)]);

describe("now_playing", () => {
	test("playing: the track and its artist, one track card", async () => {
		const o = await run();
		expect(o.ok).toBe(true);
		expect(o.text).toBe("Right now I'm listening to New Slang by The Shins.");
		expect(o.widgets).toEqual([
			{ kind: "track", v: 1, data: { name: "spotify", title: "spotify · now playing", track: "New Slang", artists: "The Shins", playing: true }, text: "spotify · now playing: New Slang (The Shins)" },
		]);
		expect(grounded(o)).toEqual([]);
	});
	test("paused: the last track played, with its album and link", async () => {
		const o = await run(feed(async () => ({ playing: false, track: "New Slang", artists: "The Shins", album: "Oh, Inverted World", url: "https://open.spotify.com/track/x" })));
		expect(o.text).toBe("Nothing's playing right now. The last thing I played was New Slang by The Shins.");
		expect(o.widgets[0]!.data).toEqual({
			name: "spotify",
			title: "spotify · last played",
			track: "New Slang",
			artists: "The Shins",
			album: "Oh, Inverted World",
			href: "https://open.spotify.com/track/x",
			playing: false,
		});
		expect(grounded(o)).toEqual([]);
	});
	test("the card carries the progress, the model doesn't", async () => {
		const o = await run(feed(async () => ({ playing: true, track: "Dive", artists: "Olivia Dean", progressMs: 61000, durationMs: 183000, at: 1797000000000 })));
		expect(o.widgets[0]!.data).toMatchObject({ track: "Dive", playing: true, progressMs: 61000, durationMs: 183000, at: 1797000000000 });
		expect(JSON.parse(o.content).data).toEqual({ playing: true, track: "Dive", artists: "Olivia Dean" });
	});
	test("the card carries the cover off Spotify's CDN, and nothing else", async () => {
		const art = "https://i.scdn.co/image/ab67616d00001e02cover";
		const o = await run(feed(async () => ({ playing: true, track: "Dive", artists: "Olivia Dean", art })));
		expect(o.widgets[0]!.data).toMatchObject({ art });
		expect(JSON.parse(o.content).data.art).toBeUndefined();
		const bad = await run(feed(async () => ({ playing: true, track: "Dive", artists: "Olivia Dean", art: "https://evil.com/x.png" })));
		expect(bad.widgets[0]!.data).not.toHaveProperty("art");
	});
	test("the feed answers with no track: none, no card, and why", async () => {
		const o = await run(testLoader({ today: TODAY, empty: ["spotify"] }));
		expect(o.ok).toBe(true);
		expect(o.text).toBe("Spotify isn't showing anything I've played right now.");
		expect(o.widgets).toEqual([]);
		expect(o.facts).toEqual([]);
		expect(JSON.parse(o.content).data).toEqual({ note: "No card: the Spotify feed answered with no track. Say so; never name a song." });
	});
	test("the feed doesn't answer (the load threw): it can't hear it, no card", async () => {
		const o = await run(feed(() => Promise.reject(new Error("spotify feed HTTP 503"))));
		expect(o.ok).toBe(false);
		expect(o.text).toBe("I can't hear my music right now: the Spotify feed didn't answer.");
		expect(o.widgets).toEqual([]);
	});
	test("a strict tool with no input: anything passed is refused", () => {
		expect(REGISTRY.tools(TODAY).find((t) => t.name === "now_playing")!.input_schema).toMatchObject({ properties: {}, additionalProperties: false });
		for (const bad of [{ x: 1 }, { track: "New Slang" }]) expect(REGISTRY.call("now_playing", bad, TODAY)).toBeNull();
	});
});
