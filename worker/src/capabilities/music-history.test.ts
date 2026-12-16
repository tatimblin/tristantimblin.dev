import { describe, expect, test } from "bun:test";
import { REGISTRY } from ".";
import { ungrounded } from "../ai/grounding";
import { memoryLoader, type Load } from "../core/source";
import { MUSIC_SINCE, testLoader } from "../../test-support/data-stub";

const TODAY = "2026-12-15";

/** Runs a music tool on a loader: the stand-ins' by default. */
async function run(name: string, input: Record<string, unknown>, load: Load = testLoader({ today: TODAY })) {
	const call = REGISTRY.call(name, input, TODAY);
	if (!call) throw new Error(`refused ${name} ${JSON.stringify(input)}`);
	return REGISTRY.run(call, { load, today: TODAY });
}
/** The words are grounded in the facts and the cards' own text. */
const grounded = (o: Awaited<ReturnType<typeof run>>) => ungrounded(o.text, [...o.facts, ...o.widgets.map((w) => w.text)]);
/** A loader whose Data Worker answers nothing. */
const unreachable = memoryLoader(() => "");

describe("music_wrapped", () => {
	test("this year, whole: the template's words and the wrapped card", async () => {
		const o = await run("music_wrapped", {});
		expect(o.ok).toBe(true);
		expect(o.text).toBe(
			"So far in 2026 I've listened for 41,280 minutes over 12,904 plays. My top artist is The Shins (600 plays) and my top song New Slang by The Shins (98 plays).",
		);
		expect(o.widgets).toHaveLength(1);
		const w = o.widgets[0]!;
		expect(w.kind).toBe("wrapped");
		expect(w.data).toMatchObject({
			name: "spotify",
			title: "spotify · 2026 wrapped",
			display: "41,280",
			unit: "min",
			items: [
				{ label: "plays", value: "12,904" },
				{ label: "artists", value: "1,021" },
				{ label: "new", value: "312" },
			],
			album: { name: "Oh, Inverted World", artist: "The Shins", plays: 402 },
			lateNight: 0.18,
			caption: "so far, through Dec 15",
		});
		expect((w.data as { artists: unknown[]; tracks: unknown[] }).artists).toHaveLength(5);
		expect((w.data as { tracks: { name: string }[] }).tracks[0]).toEqual({ name: "New Slang", artist: "The Shins", plays: 98 });
		expect(grounded(o)).toEqual([]);
	});
	test("a year the history starts in: says so, never calls it the year", async () => {
		const o = await run("music_wrapped", { year: 2025 });
		expect(o.text).toStartWith("I only have my listening history since March 2, 2025, so this isn't all of 2025. From March 2, 2025 to December 31, 2025 I listened");
		expect(o.widgets[0]!.data).toMatchObject({ title: "spotify · since Mar 2, 2025", caption: "my listening history starts Mar 2, 2025" });
		// Every artist is new before the history reaches back: left out.
		expect((o.widgets[0]!.data as { items: { label: string }[] }).items.map((i) => i.label)).toEqual(["plays", "artists"]);
		expect(JSON.parse(o.content).data).toMatchObject({ complete: false, historyStart: MUSIC_SINCE, note: expect.stringContaining("not all of 2025") });
		expect(grounded(o)).toEqual([]);
	});
	test("a year before the history: honest, no card", async () => {
		const o = await run("music_wrapped", { year: 2009 });
		expect(o.text).toBe("I only have my listening history since March 2, 2025, so I can't say what I listened to in 2009.");
		expect(o.widgets).toEqual([]);
		expect(grounded(o)).toEqual([]);
	});
	test("no history at all, or no Data Worker", async () => {
		const empty = await run("music_wrapped", {}, testLoader({ today: TODAY, empty: ["music.wrapped"] }));
		expect(empty.text).toBe("I don't have any listening history yet.");
		expect(empty.widgets).toEqual([]);
		const down = await run("music_wrapped", {}, unreachable);
		expect(down.ok).toBe(false);
		expect(down.text).toBe("I can't reach my listening history right now.");
	});
	test("one call each: where the history starts comes with the answer", async () => {
		const calls: { source: string; tool: string; input: Record<string, unknown> }[] = [];
		const load = testLoader({ today: TODAY, calls });
		await run("music_wrapped", { year: 2009 }, load);
		await run("music_moments", { year: 2025 }, load);
		await run("music_stats", { metric: "top", kind: "track", year: 2025 }, load);
		expect(calls.map((c) => c.tool)).toEqual(["wrapped", "moments", "stats"]);
	});
	test("an older scrobbler without since: no \"since …\" said, nothing made up", async () => {
		const rpc = { call: async () => ({ year: 2009, from: "2009-01-01", through: "2009-01-01", complete: false, minutes: 0, plays: 0, artists: 0, new_artists: 0, top_artists: [], top_tracks: [], top_album: null, late_night_share: 0, peak_hour: null }) };
		const o = await run("music_wrapped", { year: 2009 }, memoryLoader(() => "", { rpc }));
		expect(o.text).toBe("My listening history has nothing from 2009.");
		expect(o.widgets).toEqual([]);
	});
	test("refused: a year it doesn't take", () => {
		for (const bad of [{ year: 1999 }, { year: 2027 }, { year: "2025" }, { year: 2025, extra: 1 }]) expect(REGISTRY.call("music_wrapped", bad, TODAY), JSON.stringify(bad)).toBeNull();
	});
	test("free: this year and any year, as typed", () => {
		expect(REGISTRY.suggestion("What did you listen to this year?", TODAY)).toEqual({ id: "music.wrapped", calls: [{ name: "music_wrapped", input: { year: null } }] });
		expect(REGISTRY.suggestion("what did you listen to in 2025", TODAY)).toEqual({ id: "music.year", calls: [{ name: "music_wrapped", input: { year: 2025 } }] });
		expect(REGISTRY.suggestion("what did you listen to in 2009?", TODAY)).toMatchObject({ calls: [{ input: { year: 2009 } }] });
		// A year the tool doesn't take goes to the model.
		expect(REGISTRY.suggestion("what did you listen to in 1999?", TODAY)).toBeNull();
	});
	test("follow-ups: who was new, the longest streak, the year before's top songs, each free", async () => {
		const o = await run("music_wrapped", {});
		const offers = REGISTRY.next([{ call: o.call, result: o.result }], TODAY);
		expect(offers.slice(0, 3).map((x) => x.label)).toEqual(["who did you discover this year?", "what was your longest streak this year?", "how much do you listen late at night?"]);
		expect(REGISTRY.followups([{ call: o.call, result: o.result }], TODAY).map((x) => x.label)).toEqual(["who did you discover this year?", "what was your longest streak this year?"]);
		for (const label of ["who did you discover this year?", "what was your longest streak this year?", "how much do you listen late at night?", "top songs in 2025?"]) expect(REGISTRY.isSuggestion(label, TODAY), label).toBe(true);
	});
});

describe("music_stats", () => {
	test("top songs of a year: a ranked list, honest about where the history starts", async () => {
		const calls: { source: string; tool: string; input: Record<string, unknown> }[] = [];
		const o = await run("music_stats", { metric: "top", kind: "track", year: 2025, limit: 3 }, testLoader({ today: TODAY, calls }));
		expect(calls[0]).toEqual({ source: "music", tool: "stats", input: { metric: "top", kind: "track", period: "2025", limit: 3 } });
		expect(o.text).toBe(
			"I only have my listening history since March 2, 2025, so this counts from then. My top songs in 2025: 1. New Slang by The Shins (78 plays), 2. Nobody by Mitski (71 plays), 3. Dive by Olivia Dean (64 plays).",
		);
		expect(o.widgets[0]).toMatchObject({ kind: "list", data: { title: "spotify · top songs · 2025", items: [{ label: "01 New Slang", value: "78 plays", detail: "The Shins" }, {}, {}], caption: "my listening history starts Mar 2, 2025" } });
		expect(grounded(o)).toEqual([]);
	});
	test("a count, a month, a first: each its card", async () => {
		const count = await run("music_stats", { metric: "count", kind: "total", year: 2026, month: 3 });
		expect(count.text).toBe("In March 2026 I listened for 41,280 minutes over 12,904 plays.");
		expect(count.widgets[0]).toMatchObject({ kind: "stat", data: { display: "12,904", unit: "plays", items: [{ label: "minutes", value: "41,280" }] } });
		const first = await run("music_stats", { metric: "first", kind: "artist", artist: "Mitski" });
		expect(first.text).toBe("I first heard Mitski on March 2, 2025.");
		expect(first.widgets[0]).toMatchObject({ kind: "stat", data: { title: "spotify · first heard", display: "Mitski", caption: "Mar 2, 2025" } });
		const nobody = await run("music_stats", { metric: "first", kind: "artist", artist: "Nobody Heard Of" });
		expect(nobody.text).toBe("I can't find Nobody Heard Of in my listening history.");
		expect(nobody.widgets).toEqual([]);
		for (const o of [count, first]) expect(grounded(o)).toEqual([]);
	});
	test("refused: a month with no year, total with anything but count, free text", async () => {
		const month = await run("music_stats", { metric: "count", kind: "total", month: 3 });
		expect(month.refused).toBe("month needs a year.");
		const total = await run("music_stats", { metric: "top", kind: "total" });
		expect(total.refused).toContain('"total"');
		for (const bad of [{ metric: "sum", kind: "track" }, { metric: "top", kind: "genre" }, { metric: "top", kind: "track", limit: 21 }, { metric: "top", kind: "track", sql: "SELECT 1" }])
			expect(REGISTRY.call("music_stats", bad, TODAY), JSON.stringify(bad)).toBeNull();
	});
	test("free: top songs, artists or albums in a year or a month", () => {
		expect(REGISTRY.suggestion("top songs in 2025?", TODAY)).toMatchObject({ id: "music.top", calls: [{ name: "music_stats", input: { metric: "top", kind: "track", year: 2025, month: null, limit: 5 } }] });
		expect(REGISTRY.suggestion("what were your top artists in march 2026", TODAY)).toMatchObject({ calls: [{ input: { kind: "artist", year: 2026, month: 3 } }] });
		expect(REGISTRY.suggestion("top songs in smarch 2026", TODAY)).toBeNull();
	});
});

describe("music_moments", () => {
	test("a whole year: one card per moment, in the order asked, grounded", async () => {
		const o = await run("music_moments", { kinds: ["streaks", "late_night", "obsession", "discoveries", "comebacks"] });
		expect(o.widgets.map((w) => `${w.kind}:${(w.data as { title: string }).title}`)).toEqual([
			"stat:spotify · longest streak · 2026",
			"stat:spotify · late nights · 2026",
			"stat:spotify · obsession · 2026",
			"list:spotify · discovered in 2026",
			"list:spotify · comebacks in 2026",
		]);
		expect(o.text).toBe(
			"My longest streak this year was Mitski, 23 days in a row from March 3 to March 25. 18% of my listening this year was after midnight, and I listen most around 11pm. My biggest obsession this year was Nobody by Mitski: 41 plays the week of March 9, 62% of everything I played that week. New to me this year: Olivia Dean (380 plays, first on Feb 14) and Geese (41 plays, first on Jun 1). Back this year: Lorde after 412 days away.",
		);
		expect(o.widgets[0]!.data).toMatchObject({ display: "23", unit: "days", items: [{ label: "The Shins", value: "12 days" }], caption: "Mitski, Mar 3–25" });
		expect(grounded(o)).toEqual([]);
	});
	test("a year the history starts in: no discoveries or comebacks, and says why", async () => {
		const o = await run("music_moments", { year: 2025, kinds: ["discoveries", "comebacks", "streaks"] });
		expect(o.text).toStartWith("I only have my listening history since March 2, 2025, so this isn't all of 2025. I can't tell who's new to me until the rest of my history is in. I can't tell who came back");
		expect(o.widgets.map((w) => w.kind)).toEqual(["stat"]);
		expect(JSON.parse(o.content).data.note).toContain("never name any");
	});
	test("asks the Data Worker with flat inputs", async () => {
		const calls: { source: string; tool: string; input: Record<string, unknown> }[] = [];
		await run("music_moments", { kinds: ["late_night"] }, testLoader({ today: TODAY, calls }));
		expect(calls[0]).toEqual({ source: "music", tool: "moments", input: { kinds: "late_night", limit: 3 } });
	});
	test("free questions, and follow-ups that parse back to their call", async () => {
		expect(REGISTRY.suggestion("who did you discover in 2025?", TODAY)).toMatchObject({ calls: [{ name: "music_moments", input: { year: 2025, kinds: ["discoveries"], limit: 3 } }] });
		expect(REGISTRY.suggestion("what was your longest streak", TODAY)).toMatchObject({ calls: [{ input: { year: null, kinds: ["streaks"] } }] });
		expect(REGISTRY.suggestion("how much do you listen late at night?", TODAY)).toMatchObject({ calls: [{ input: { kinds: ["late_night"] } }] });
		const o = await run("music_moments", { kinds: ["discoveries"] });
		expect(REGISTRY.followups([{ call: o.call, result: o.result }], TODAY).map((x) => x.label)).toEqual(["what was your longest streak this year?", "what was your obsession this year?"]);
	});
	test("unreachable and refused", async () => {
		expect((await run("music_moments", {}, unreachable)).text).toBe("I can't reach my listening history right now.");
		for (const bad of [{ kinds: [] }, { kinds: ["naps"] }, { limit: 11 }]) expect(REGISTRY.call("music_moments", bad, TODAY), JSON.stringify(bad)).toBeNull();
	});
});
