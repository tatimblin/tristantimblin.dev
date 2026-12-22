import { describe, expect, test } from "bun:test";
import { REGISTRY } from ".";
import { ungrounded } from "../ai/grounding";
import { memoryLoader, type Load } from "../core/source";
import { MUSIC_SINCE, testLoader } from "../../test-support/data-stub";
import { frameOf, partOf } from "../../test-support/cards";

const TODAY = "2026-12-15";

/** Runs a music tool on a loader: the stand-ins' by default. */
async function run(name: string, input: Record<string, unknown>, load: Load = testLoader({ today: TODAY })) {
	const call = REGISTRY.call(name, input, TODAY);
	if (!call) throw new Error(`refused ${name} ${JSON.stringify(input)}`);
	return REGISTRY.run(call, { load, today: TODAY });
}
/** The words are grounded in the facts and the cards' own text. */
const grounded = (o: Awaited<ReturnType<typeof run>>) => ungrounded(o.text, [...o.facts, ...o.widgets.map((w) => w.text)]);
/** A year wrapped, as stats asks it. */
const WRAPPED = { verb: "stats", metric: "wrapped", by: "total" } as const;
/** A loader whose Data Worker answers nothing. */
const unreachable = memoryLoader(() => "");
/** The stand-ins' answers less their pictures: no art yet. */
const noArt = ((): Load => {
	const load = testLoader({ today: TODAY });
	return (async (...args: Parameters<Load>) => JSON.parse(JSON.stringify(await load(...args), (k, v) => (k.endsWith("_images") ? undefined : v)))) as Load;
})();
const rowsOf = (w: Parameters<typeof partOf>[0]) => partOf(w, "rows");
/** No image or link reaches the model. */
const modelReads = (o: Awaited<ReturnType<typeof run>>) => expect(o.content).not.toMatch(/https:|_images|"url"/);

describe("music_wrapped", () => {
	test("this year, whole: the template's words and the wrapped card", async () => {
		const o = await run("music_wrapped", WRAPPED);
		expect(o.ok).toBe(true);
		expect(o.text).toBe(
			"So far in 2026, my top artist is The Shins and my top song New Slang by The Shins.",
		);
		expect(o.widgets).toHaveLength(1);
		const w = o.widgets[0]!;
		// The minutes, then the top artist, song and album with their pictures.
		expect(frameOf(w)).toMatchObject({
			name: "spotify",
			title: "spotify · 2026 wrapped",
			parts: [
				{
					type: "figure",
					source: "music",
					display: "41,280",
					unit: "min",
					stats: [
						{ label: "plays", value: "12,904" },
						{ label: "artists", value: "1,021" },
						{ label: "new", value: "312" },
					],
				},
				{ type: "rows", form: "images" },
			],
			caption: ["late nights: 18% after midnight", "so far, through Dec 15"],
		});
		expect(frameOf(w).parts).toHaveLength(2);
		expect(rowsOf(w).rows).toEqual([
			{ title: "The Shins", lead: "top artist", value: "600 plays", href: "https://open.spotify.com/artist/the-shins", media: { src: "https://i.scdn.co/image/the-shins-300", ratio: 1 } },
			{ title: "New Slang", lead: "top song", value: "98 plays", detail: "The Shins", href: "https://open.spotify.com/track/new-slang", media: { src: "https://i.scdn.co/image/new-slang-300", ratio: 1 } },
			{ title: "Oh, Inverted World", lead: "top album", value: "402 plays", detail: "The Shins", href: "https://open.spotify.com/album/oh-inverted-world", media: { src: "https://i.scdn.co/image/oh-inverted-world-300", ratio: 1 } },
		]);
		expect(grounded(o)).toEqual([]);
		modelReads(o);
	});
	test("no art: the minutes over the ranked top fives, the album in the caption", async () => {
		const o = await run("music_wrapped", WRAPPED, noArt);
		const f = frameOf(o.widgets[0]!);
		expect(f).toMatchObject({
			parts: [{ type: "figure" }, { type: "rows", label: "top artists" }, { type: "rows", label: "top songs" }],
			caption: ["top album: Oh, Inverted World by The Shins", "late nights: 18% after midnight", "so far, through Dec 15"],
		});
		const [, artists, songs] = f.parts as { rows: unknown[] }[];
		expect(artists!.rows).toHaveLength(5);
		expect(songs!.rows[0]).toEqual({ title: "01 New Slang", value: "98 plays", detail: "The Shins" });
		// The lists are on the card: not offered as questions.
		expect(REGISTRY.followups([{ call: o.call, result: o.result }], TODAY).map((x) => x.label)).toEqual(["who did you discover this year?", "what was your longest streak this year?"]);
	});
	test("its others: the top fives alone, with their pictures", async () => {
		const o = await run("music_wrapped", WRAPPED);
		const offered = REGISTRY.offered(o);
		expect(offered.label).toBe("minutes, top artist, song and album, 2026");
		expect(offered.others.map((x) => [x.key, rowsOf(x.widget).form, rowsOf(x.widget).rows.length])).toEqual([["top_artists", "images", 5], ["top_songs", "images", 5]]);
	});
	test("a year the history starts in: says so, never calls it the year", async () => {
		const o = await run("music_wrapped", { ...WRAPPED, year: 2025 });
		expect(o.text).toStartWith("I only have my listening history since March 2, 2025, so this isn't all of 2025. From March 2, 2025 to December 31, 2025, my top artist was");
		expect(frameOf(o.widgets[0]!)).toMatchObject({ title: "spotify · since Mar 2, 2025" });
		expect(frameOf(o.widgets[0]!).caption).toContain("my listening history starts Mar 2, 2025");
		// Every artist is new before the history reaches back: left out.
		expect(partOf(o.widgets[0]!, "figure").stats!.map((i) => i.label)).toEqual(["plays", "artists"]);
		expect(JSON.parse(o.content).data).toMatchObject({ complete: false, historyStart: MUSIC_SINCE, note: expect.stringContaining("not all of 2025") });
		expect(grounded(o)).toEqual([]);
	});
	test("a year before the history: honest, no card", async () => {
		const o = await run("music_wrapped", { ...WRAPPED, year: 2009 });
		expect(o.text).toBe("I only have my listening history since March 2, 2025, so I can't say what I listened to in 2009.");
		expect(o.widgets).toEqual([]);
		expect(grounded(o)).toEqual([]);
	});
	test("no history at all, or no Data Worker", async () => {
		const empty = await run("music_wrapped", WRAPPED, testLoader({ today: TODAY, empty: ["music.wrapped"] }));
		expect(empty.text).toBe("I don't have any listening history yet.");
		expect(empty.widgets).toEqual([]);
		const down = await run("music_wrapped", WRAPPED, unreachable);
		expect(down.ok).toBe(false);
		expect(down.text).toBe("I can't reach my listening history right now.");
	});
	test("one call each: where the history starts comes with the answer", async () => {
		const calls: { source: string; tool: string; input: Record<string, unknown> }[] = [];
		const load = testLoader({ today: TODAY, calls });
		await run("music_wrapped", { ...WRAPPED, year: 2009 }, load);
		await run("music_moments", { verb: "list", sort: "moments", year: 2025 }, load);
		await run("music_stats", { verb: "list", sort: "top_songs", year: 2025 }, load);
		expect(calls.map((c) => c.tool)).toEqual(["wrapped", "moments", "stats"]);
	});
	test("an older scrobbler without since: no \"since …\" said, nothing made up", async () => {
		const rpc = { call: async () => ({ year: 2009, from: "2009-01-01", through: "2009-01-01", complete: false, minutes: 0, plays: 0, artists: 0, new_artists: 0, top_artists: [], top_tracks: [], top_album: null, late_night_share: 0, peak_hour: null }) };
		const o = await run("music_wrapped", { ...WRAPPED, year: 2009 }, memoryLoader(() => "", { rpc }));
		expect(o.text).toBe("My listening history has nothing from 2009.");
		expect(o.widgets).toEqual([]);
	});
	test("refused: a year it doesn't take", () => {
		for (const bad of [{ year: 1999 }, { year: 2027 }, { year: "2025" }, { year: 2025, extra: 1 }, { month: "2025-03" }, { period: "all_time" }])
			expect(REGISTRY.call("music_wrapped", { ...WRAPPED, ...bad }, TODAY), JSON.stringify(bad)).toBeNull();
		expect(REGISTRY.use("stats", { source: "music", metric: "wrapped", by: "total", year: 2027 }, TODAY)).toEqual({ error: "year: Too big: expected number to be <=2026" });
		expect(REGISTRY.call("music_wrapped", { year: 2025 }, TODAY)).toBeNull();
	});
	test("free: this year and any year, as typed", () => {
		expect(REGISTRY.suggestion("What did you listen to this year?", TODAY)).toEqual({ id: "music.wrapped", calls: [{ name: "music_wrapped", input: { ...WRAPPED, period: "this_year", month: null, year: null } }] });
		expect(REGISTRY.suggestion("what did you listen to in 2025", TODAY)).toEqual({ id: "music.year", calls: [{ name: "music_wrapped", input: { ...WRAPPED, period: null, month: null, year: 2025 } }] });
		expect(REGISTRY.suggestion("what did you listen to in 2009?", TODAY)).toMatchObject({ calls: [{ input: { year: 2009 } }] });
		// A year the tool doesn't take goes to the model.
		expect(REGISTRY.suggestion("what did you listen to in 1999?", TODAY)).toBeNull();
	});
	test("follow-ups: the year's top fives, who was new, the longest streak, the year before's top songs, each free", async () => {
		const o = await run("music_wrapped", WRAPPED);
		const offers = REGISTRY.next([{ call: o.call, result: o.result }], TODAY);
		expect(offers.slice(0, 3).map((x) => x.label)).toEqual(["top artists in 2026?", "top songs in 2026?", "who did you discover this year?"]);
		expect(REGISTRY.followups([{ call: o.call, result: o.result }], TODAY).map((x) => x.label)).toEqual(["top artists in 2026?", "top songs in 2026?"]);
		for (const label of ["top artists in 2026?", "top songs in 2026?", "who did you discover this year?", "what was your longest streak this year?", "how much do you listen late at night?", "top songs in 2025?"]) expect(REGISTRY.isSuggestion(label, TODAY), label).toBe(true);
	});
});

describe("music_stats", () => {
	test("top songs of a year: a ranked list, honest about where the history starts", async () => {
		const calls: { source: string; tool: string; input: Record<string, unknown> }[] = [];
		const o = await run("music_stats", { verb: "list", sort: "top_songs", year: 2025, limit: 3 }, testLoader({ today: TODAY, calls }));
		expect(calls[0]).toEqual({ source: "music", tool: "stats", input: { metric: "top", kind: "track", period: "2025", limit: 3 } });
		expect(o.text).toBe(
			"I only have my listening history since March 2, 2025, so this counts from then. My top songs in 2025: 1. New Slang by The Shins (78 plays), 2. Nobody by Mitski (71 plays), 3. Dive by Olivia Dean (64 plays).",
		);
		expect(o.widgets[0]).toMatchObject({ kind: "card", data: { title: "spotify · top songs · 2025", parts: [{ type: "rows", source: "music", rows: [{ title: "01 New Slang", value: "78 plays", detail: "The Shins" }, {}, {}] }], caption: "my listening history starts Mar 2, 2025" } });
		expect(grounded(o)).toEqual([]);
		modelReads(o);
	});
	test("a top's pictures: an empty slot where one has none, dense with none or past ten", async () => {
		const rows = async (load: Load, sort = "top_artists", limit = 5) => rowsOf((await run("music_stats", { verb: "list", sort, year: 2026, limit }, load)).widgets[0]!);
		const art = await rows(testLoader({ today: TODAY }));
		expect(art.form).toBe("images");
		expect(art.rows.map((r) => r.media?.src)).toEqual(["the-shins", "mitski", undefined, "olivia-dean", "lorde"].map((s) => s && `https://i.scdn.co/image/${s}-300`));
		expect(art.rows[2]).toEqual({ title: "03 Big Thief", value: "420 plays", href: "https://open.spotify.com/artist/big-thief" });
		const none = await rows(noArt);
		expect(none.form).toBeUndefined();
		expect(none.rows[0]).toEqual({ title: "01 The Shins", value: "600 plays" });

		// Eleven rows, art off Spotify's CDN, links off Spotify, an artist with only a cover.
		const images = (host: string) => [{ url: `https://${host}/image/a`, width: 300, height: 300 }];
		const top = (n: number, extra: object) =>
			memoryLoader(() => "", { rpc: { call: async () => ({ metric: "top", kind: "artist", from: "2026-01-01", to: "2026-12-31", complete: true, rows: Array.from({ length: n }, (_, i) => ({ name: `Artist ${i}`, plays: 1, minutes: 1, ...extra })) }) } });
		const good = { artist_images: images("i.scdn.co"), url: "https://open.spotify.com/artist/a" };
		expect((await rows(top(10, good), "top_artists", 10)).form).toBe("images");
		const long = await rows(top(11, good), "top_artists", 11);
		expect([long.form, long.rows[0]!.href, long.rows[0]!.media]).toEqual([undefined, undefined, undefined]);
		expect((await rows(top(2, { artist_images: images("evil.com") }))).form).toBeUndefined();
		expect((await rows(top(2, { album_images: images("i.scdn.co") }))).form).toBeUndefined();
		expect((await rows(top(2, { ...good, url: "https://open.spotify.com.evil.com/a" }))).rows[0]).toEqual({ title: "01 Artist 0", value: "1 play", media: { src: "https://i.scdn.co/image/a", ratio: 1 } });
	});
	test("a month's count: its card", async () => {
		const count = await run("music_stats", { verb: "stats", metric: "plays", by: "total", month: "2026-03" });
		expect(count.text).toBe("In March 2026 I listened for 41,280 minutes over 12,904 plays.");
		expect(count.widgets[0]).toMatchObject({ kind: "card", data: { title: "spotify · listening · March 2026", parts: [{ type: "figure", display: "12,904", unit: "plays", stats: [{ label: "minutes", value: "41,280" }] }] } });
		expect(grounded(count)).toEqual([]);
	});
	test("refused: a year to come, free text", async () => {
		expect(REGISTRY.use("list", { source: "music", sort: "top_songs", month: "2027-01" }, TODAY)).toEqual({ error: "year: Too big: expected number to be <=2026" });
		// One artist or song, and first and last plays, went with the music_stats tool.
		for (const bad of [
			{ verb: "stats", metric: "sum", by: "total" },
			{ verb: "stats", metric: "plays", by: "day" },
			{ verb: "stats", metric: "plays", by: "total", artist: "Mitski" },
			{ verb: "list", sort: "top_genres" },
			{ verb: "list", sort: "top_songs", limit: 21 },
			{ verb: "list", sort: "top_songs", sql: "SELECT 1" },
			{ verb: "list", sort: "top_songs", year: 2027 },
			{ metric: "top", kind: "track" },
		])
			expect(REGISTRY.call("music_stats", bad, TODAY), JSON.stringify(bad)).toBeNull();
	});
	test("free: top songs, artists or albums in a year or a month", () => {
		expect(REGISTRY.suggestion("top songs in 2025?", TODAY)).toMatchObject({ id: "music.top", calls: [{ name: "music_stats", input: { verb: "list", sort: "top_songs", period: null, year: 2025, month: null, limit: 5 } }] });
		expect(REGISTRY.suggestion("what were your top artists in march 2026", TODAY)).toMatchObject({ calls: [{ input: { sort: "top_artists", month: "2026-03" } }] });
		expect(REGISTRY.suggestion("top songs in 2031", TODAY)).toBeNull();
		expect(REGISTRY.suggestion("top songs in smarch 2026", TODAY)).toBeNull();
	});
});

describe("music_moments", () => {
	test("a whole year: one card per moment, grounded", async () => {
		const o = await run("music_moments", { verb: "list", sort: "moments" });
		expect(o.widgets.map((w) => `${frameOf(w).parts[0]!.type}:${frameOf(w).title}`)).toEqual([
			"rows:spotify · discovered in 2026",
			"figure:spotify · longest streak · 2026",
			"rows:spotify · obsession · 2026",
			"rows:spotify · comebacks in 2026",
			"figure:spotify · late nights · 2026",
		]);
		expect(o.text).toBe(
			"New to me this year: Olivia Dean (380 plays, first on Feb 14) and Geese (41 plays, first on Jun 1). My longest streak this year was Mitski, 23 days in a row from March 3 to March 25. My biggest obsession this year was Nobody by Mitski: 41 plays the week of March 9, 62% of everything I played that week. Back this year: Lorde after 412 days away. 18% of my listening this year was after midnight, and I listen most around 11pm.",
		);
		expect(partOf(o.widgets[1]!, "figure")).toMatchObject({ display: "23", unit: "days", stats: [{ label: "The Shins", value: "12 days" }], note: "Mitski, Mar 3–25" });
		expect(o.widgets.map((w) => (frameOf(w).parts[0] as { form?: string }).form)).toEqual(["images", undefined, "images", "images", undefined]);
		// One song: its cover large, so at least 256px wide.
		expect(rowsOf(o.widgets[2]!).rows).toEqual([
			{ title: "Nobody", value: "41 plays", detail: "62% of the week of Mar 9 · Mitski", href: "https://open.spotify.com/track/nobody", media: { src: "https://i.scdn.co/image/nobody-300", ratio: 1 } },
		]);
		expect(grounded(o)).toEqual([]);
		modelReads(o);
	});
	test("no art: the obsession is a figure, the lists dense", async () => {
		const o = await run("music_moments", { verb: "list", sort: "moments" }, noArt);
		expect(partOf(o.widgets[2]!, "figure")).toMatchObject({ display: "Nobody", stats: [{ label: "plays", value: "41" }, { label: "of the week", value: "62%" }], note: "Mitski · week of Mar 9" });
		expect(rowsOf(o.widgets[0]!).form).toBeUndefined();
		expect(rowsOf(o.widgets[3]!).rows).toEqual([{ title: "Lorde", value: "412 days away", detail: "back Jun 16, 30 plays" }]);
	});
	test("a year the history starts in: no discoveries or comebacks, and says why", async () => {
		const o = await run("music_moments", { verb: "list", sort: "moments", year: 2025 });
		expect(o.text).toStartWith("I only have my listening history since March 2, 2025, so this isn't all of 2025. I can't tell who's new to me until the rest of my history is in. My longest streak in 2025");
		expect(o.text).toContain("I can't tell who came back until the rest of my history is in.");
		expect(o.widgets.map((w) => frameOf(w).parts.map((p) => p.type).join("+"))).toEqual(["figure", "rows", "figure"]);
		expect(JSON.parse(o.content).data.note).toContain("Discoveries and comebacks can't be told yet");
	});
	test("asks the Data Worker with flat inputs", async () => {
		const calls: { source: string; tool: string; input: Record<string, unknown> }[] = [];
		await run("music_moments", { verb: "list", sort: "late_night" }, testLoader({ today: TODAY, calls }));
		expect(calls[0]).toEqual({ source: "music", tool: "moments", input: { kinds: "late_night", limit: 3 } });
		// A period resolves from today: last year's moments, last month's plays.
		await run("music_moments", { verb: "list", sort: "moments", period: "last_year" }, testLoader({ today: TODAY, calls }));
		await run("music_stats", { verb: "stats", metric: "plays", by: "total", period: "last_month" }, testLoader({ today: TODAY, calls }));
		expect(calls.slice(1).map((c) => [c.input.year, c.input.period])).toEqual([[2025, undefined], [undefined, "2026-11"]]);
	});
	test("free questions, and follow-ups that parse back to their call", async () => {
		expect(REGISTRY.suggestion("who did you discover in 2025?", TODAY)).toMatchObject({ calls: [{ name: "music_moments", input: { verb: "list", sort: "discoveries", year: 2025, limit: 3 } }] });
		expect(REGISTRY.suggestion("what was your longest streak", TODAY)).toMatchObject({ calls: [{ input: { sort: "streaks", year: null } }] });
		expect(REGISTRY.suggestion("how much do you listen late at night?", TODAY)).toMatchObject({ calls: [{ input: { sort: "late_night" } }] });
		const o = await run("music_moments", { verb: "list", sort: "discoveries" });
		expect(REGISTRY.followups([{ call: o.call, result: o.result }], TODAY).map((x) => x.label)).toEqual(["what was your longest streak this year?", "what was your obsession this year?"]);
	});
	test("unreachable and refused", async () => {
		expect((await run("music_moments", { verb: "list", sort: "moments" }, unreachable)).text).toBe("I can't reach my listening history right now.");
		for (const bad of [{ kinds: ["streaks"] }, { verb: "list", sort: "naps" }, { verb: "list", sort: "moments", limit: 21 }, { verb: "list", sort: "moments", period: "all_time" }])
			expect(REGISTRY.call("music_moments", bad, TODAY), JSON.stringify(bad)).toBeNull();
		// More than 10 of each asked is 10.
		const calls: { source: string; tool: string; input: Record<string, unknown> }[] = [];
		await run("music_moments", { verb: "list", sort: "streaks", limit: 15 }, testLoader({ today: TODAY, calls }));
		expect(calls[0]!.input.limit).toBe(10);
	});
});
