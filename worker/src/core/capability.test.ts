import { describe, expect, test } from "bun:test";
import { z } from "zod";
import { REGISTRY } from "../capabilities";
import { ask, HELP_TEXT, opening, slugOf, type Model } from "./ask";
import { claudeModel } from "../ai/converse";
import { fakeStream, use } from "../../test-support/fake-stream";
import { memoryLoader } from "./source";
import { cursiveStub } from "../../test-support/cursive-stub";
import { stat, topics } from "@whois/chat-protocol/cards";
import { defineCapability, defineRegistry, type ToolCall } from "./capability";
import { turnRecord } from "./transcript";
import { checkEvent, type AskEvent, type HeadingEvent, type WidgetEvent } from "@whois/chat-protocol/events";
import { rideStub } from "../../test-support/data-stub";

const TODAY = "2026-12-12";
/** The tools sent strict: the verbs and decline. */
/** A music_stats input's filters and window at their defaults. */
const NO_FILTER = { year: null, month: null, artist: null, track: null, limit: 5 };
const CSV = "date,rides,distance,duration\n2026-10-01,90,480.0,190000\n2026-11-01,100,500.0,200000\n2026-11-30,120,540.0,214400\n2026-12-11,125,552.3,218000\n";
const src = memoryLoader(() => "", { rpc: rideStub(CSV), live: { spotify: async () => ({ playing: true, track: "New Slang", artists: "The Shins" }), cursive: cursiveStub } });
/** Claude on a fake stream, calling these tools and then saying nothing,
 *  so the templates speak. */
const calling = (...calls: { name: string; input: Record<string, unknown> }[]): Model =>
	claudeModel(fakeStream({ content: calls.map((c, i) => use(c.name, c.input, `toolu_${i}`)) }, { content: [] }).stream, () => {});
/** A model that declines, naming the subject. */
const declining = (subject?: string): Model => calling({ name: "decline", input: { reason: "not_uploaded", subject: subject ?? "" } });
const all = async (g: AsyncGenerator<AskEvent>) => {
	const out: AskEvent[] = [];
	for await (const e of g) out.push(checkEvent(e));
	return out;
};

describe("the registry's tool definitions", () => {
	const tools = REGISTRY.tools(TODAY);
	test("sorted by name, no extra properties; no about or profile", () => {
		const names = tools.map((t) => t.name);
		expect(names).toEqual([...names].sort());
		expect(names).not.toContain("about");
		expect(names).not.toContain("profile");
		for (const t of tools) {
			expect(t.input_schema.additionalProperties).toBe(false);
			expect(t.input_schema.$schema).toBeUndefined();
			// Every property is required, but a strict tool's that defaults to
			// null, which is optional, and a group's views' (only `view`); none
			// carries a default.
			const props = t.input_schema.properties as Record<string, Record<string, unknown>>;
			if (!t.strict) expect(t.input_schema.required).toEqual(t.name === "site" ? ["view"] : Object.keys(props));
			for (const p of Object.values(props)) expect(p.default).toBeUndefined();
		}
	});
	test("the same day gives the same bytes", () => {
		expect(JSON.stringify(REGISTRY.tools(TODAY))).toBe(JSON.stringify(tools));
	});
});

describe("dispatch", () => {
	test("a model's input is parsed before it runs: defaults filled, bad input rejected", () => {
		expect(REGISTRY.call("rides", { month: "2026-11" }, TODAY)).toEqual({ name: "rides", input: { period: "all_time", month: "2026-11", view: "total" } });
		expect(REGISTRY.call("rides", { month: "2026-13" }, TODAY)).toBeNull();
		expect(REGISTRY.call("rides", { period: "all_time", view: "chart" }, TODAY)).toBeNull();
		expect(REGISTRY.call("rides", { period: "all_time", extra: 1 }, TODAY)).toBeNull();
		expect(REGISTRY.call("now_playing", { x: 1 }, TODAY)).toBeNull();
		expect(REGISTRY.call("weather", {}, TODAY)).toBeNull();
		expect(REGISTRY.call("rides", "nope", TODAY)).toBeNull();
	});
	test("a model's call that doesn't fit says why, by field; one replayed goes back as the model made it", () => {
		const miles = { source: "rides", metric: "miles", by: "total" };
		const bad = REGISTRY.use("stats", { ...miles, month: "2026-13", extra: 1 }, TODAY);
		expect(bad && "error" in bad && bad.error).toMatch(/^month: .+; input: .*extra/);
		expect(REGISTRY.use("weather", {}, TODAY)).toBeNull();
		const u = REGISTRY.use("stats", { ...miles, month: "2026-11" }, TODAY, "x");
		expect(u).toEqual({ call: { name: "rides", input: { period: "all_time", month: "2026-11", view: "total" }, id: "x" } });
		const back = REGISTRY.toolUse((u as { call: ToolCall }).call)!;
		expect(REGISTRY.use(back.name, back.input, TODAY, "x")).toEqual(u);
		expect(REGISTRY.toolUse({ name: "activity", input: {} })).toBeNull();
		// Retired tools in an old transcript are left out of the replay.
		expect(REGISTRY.toolUse({ name: "profile", input: { topic: "work" } })).toBeNull();
		expect(REGISTRY.toolUse({ name: "about", input: {} })).toBeNull();
	});
	test("now and find go in as their source's capability call, and back", () => {
		const cases: [string, Record<string, unknown>, ToolCall][] = [
			["now", { source: "music" }, { name: "now_playing", input: {} }],
			["now", { source: "movies" }, { name: "movies", input: { when: "next", limit: 3, film: null } }],
			["now", { source: "softball" }, { name: "softball", input: { view: "next", span: "career", limit: 5 } }],
			["now", { source: "lifting" }, { name: "lifting", input: { view: "today", exercise: null, weeks: null, by: null } }],
			["find", { source: "movies", query: "Dune" }, { name: "movies", input: { when: "film", limit: 3, film: "Dune" } }],
			["find", { source: "lifting", query: "bench" }, { name: "lifting", input: { view: "progress", exercise: "bench", weeks: null, by: null } }],
		];
		for (const [tool, input, want] of cases) {
			expect(REGISTRY.use(tool, input, TODAY, "x")).toEqual({ call: { ...want, id: "x" } });
			expect(REGISTRY.toolUse({ ...want, id: "x" })).toEqual({ name: tool, input, id: "x" });
		}
		// A source that doesn't answer the verb isn't one of its sources.
		expect(REGISTRY.use("now", { source: "rides" }, TODAY)).toMatchObject({ error: expect.stringMatching(/^source: /) });
		expect(REGISTRY.use("find", { source: "music", query: "New Slang" }, TODAY)).toMatchObject({ error: expect.stringMatching(/^source: /) });
		expect(REGISTRY.use("find", { source: "movies", query: "" }, TODAY)).toMatchObject({ error: expect.stringMatching(/^query: /) });
	});
	test("list and stats go in as their source's capability call, and back", () => {
		const cases: [string, Record<string, unknown>, ToolCall][] = [
			["list", { source: "movies", sort: "newest", limit: 1 }, { name: "movies", input: { when: "recent", limit: 1, film: null } }],
			["list", { source: "softball", sort: "newest", limit: 5 }, { name: "softball", input: { view: "recent", span: "career", limit: 5 } }],
			["list", { source: "readers", sort: "top", period: "all_time", limit: 3 }, { name: "readers", input: { view: "top", period: "all_time", limit: 3 } }],
			["list", { source: "code", sort: "top" }, { name: "code", input: { view: "projects", measure: "contributions", period: "this_week", weeks: null } }],
			["list", { source: "code", sort: "newest", period: "last_30_days" }, { name: "code", input: { view: "releases", measure: "contributions", period: "this_week", weeks: 4 } }],
			["stats", { source: "readers", metric: "visitors", by: "total", period: "this_month" }, { name: "readers", input: { view: "count", period: "this_month", limit: 3 } }],
			["stats", { source: "readers", metric: "visitors", by: "day", period: "this_year" }, { name: "readers", input: { view: "trend", period: "this_year", limit: 3 } }],
			["stats", { source: "code", metric: "active_days", by: "total", period: "last_week" }, { name: "code", input: { view: "count", measure: "days", period: "last_week", weeks: null } }],
			["stats", { source: "code", metric: "contributions", by: "day" }, { name: "code", input: { view: "days", measure: "contributions", period: "this_week", weeks: null } }],
			["stats", { source: "code", metric: "contributions", by: "week", period: "last_30_days" }, { name: "code", input: { view: "trend", measure: "contributions", period: "this_week", weeks: 4 } }],
			["stats", { source: "code", metric: "languages", by: "total", period: "last_7_days" }, { name: "code", input: { view: "languages", measure: "contributions", period: "this_week", weeks: 1 } }],
			["list", { source: "code", sort: "newest", period: "this_year" }, { name: "code", input: { view: "releases", measure: "contributions", period: "this_week", weeks: 52 } }],
			["stats", { source: "softball", metric: "record", by: "total", period: "all_time" }, { name: "softball", input: { view: "record", span: "career", limit: 5 } }],
			["stats", { source: "softball", metric: "record", by: "game", period: "this_season" }, { name: "softball", input: { view: "season", span: "latest", limit: 5 } }],
			["stats", { source: "softball", metric: "runs", by: "total", period: "this_season" }, { name: "softball", input: { view: "runs", span: "latest", limit: 5 } }],
			["stats", { source: "rides", metric: "miles", by: "total", period: "all_time" }, { name: "rides", input: { period: "all_time", month: null, view: "total" } }],
			["stats", { source: "rides", metric: "miles", by: "total", period: "all_time", month: "2026-10" }, { name: "rides", input: { period: "all_time", month: "2026-10", view: "total" } }],
			["stats", { source: "rides", metric: "miles", by: "total", period: "last_month" }, { name: "rides", input: { period: "last_month", month: null, view: "total" } }],
			["stats", { source: "rides", metric: "miles", by: "day", period: "all_time" }, { name: "rides", input: { period: "all_time", month: null, view: "by_day" } }],
			["list", { source: "rides", sort: "top", period: "all_time", month: "2026-10" }, { name: "rides", input: { period: "all_time", month: "2026-10", view: "best" } }],
			["list", { source: "lifting", sort: "newest", limit: 1 }, { name: "lifting", input: { view: "session", exercise: null, weeks: null, by: null } }],
			["stats", { source: "lifting", metric: "workouts", by: "day" }, { name: "lifting", input: { view: "lately", exercise: null, weeks: null, by: null } }],
			["stats", { source: "lifting", metric: "focus", by: "group" }, { name: "lifting", input: { view: "focus", exercise: null, weeks: null, by: null } }],
			["stats", { source: "lifting", metric: "focus", by: "region", period: "last_7_days" }, { name: "lifting", input: { view: "focus", exercise: null, weeks: 1, by: "region" } }],
			["stats", { source: "lifting", metric: "e1rm", by: "week" }, { name: "lifting", input: { view: "progress", exercise: null, weeks: null, by: null } }],
			["stats", { source: "music", metric: "wrapped", by: "total", period: "this_year" }, { name: "music_wrapped", input: { year: null } }],
			["stats", { source: "music", metric: "wrapped", by: "total", year: 2025 }, { name: "music_wrapped", input: { year: 2025 } }],
			["stats", { source: "music", metric: "plays", by: "total", period: "all_time" }, { name: "music_stats", input: { ...NO_FILTER, metric: "count", kind: "total" } }],
			["stats", { source: "music", metric: "plays", by: "total", month: "2026-03" }, { name: "music_stats", input: { ...NO_FILTER, metric: "count", kind: "total", year: 2026, month: 3 } }],
			["list", { source: "music", sort: "top_songs", year: 2025, limit: 5 }, { name: "music_stats", input: { ...NO_FILTER, metric: "top", kind: "track", year: 2025 } }],
			["list", { source: "music", sort: "top_artists", period: "all_time", limit: 10 }, { name: "music_stats", input: { ...NO_FILTER, metric: "top", kind: "artist", limit: 10 } }],
			["list", { source: "music", sort: "moments", period: "this_year", limit: 3 }, { name: "music_moments", input: { year: null, kinds: ["discoveries", "streaks", "obsession", "comebacks", "late_night"], limit: 3 } }],
			["list", { source: "music", sort: "streaks", period: "this_year", limit: 3 }, { name: "music_moments", input: { year: null, kinds: ["streaks"], limit: 3 } }],
		];
		for (const [tool, input, want] of cases) {
			expect(REGISTRY.use(tool, input, TODAY, "x"), JSON.stringify(input)).toEqual({ call: { ...want, id: "x" } });
			expect(REGISTRY.toolUse({ ...want, id: "x" })).toEqual({ name: tool, input, id: "x" });
		}
		// What a source doesn't take is refused, naming what it does.
		const error = (tool: string, input: Record<string, unknown>) => (REGISTRY.use(tool, input, TODAY) as { error: string }).error;
		// A period or year a verb resolves from today: this year's, last month's.
		expect(REGISTRY.use("stats", { source: "music", metric: "plays", by: "total", period: "last_month" }, TODAY)).toMatchObject({ call: { input: { year: 2026, month: 11 } } });
		expect(REGISTRY.use("list", { source: "music", sort: "moments", period: "last_year" }, TODAY)).toMatchObject({ call: { input: { year: 2025 } } });
		// Rides: by day is the last 7 days only; a month only where a source takes one.
		expect(error("stats", { source: "rides", metric: "miles", by: "day", period: "this_month" })).toBe("by: day is the log's last 7 days, not this_month: ask it with no period");
		expect(error("stats", { source: "rides", metric: "miles", by: "day", month: "2026-11" })).toMatch(/^by: day is the log's last 7 days/);
		expect(error("stats", { source: "readers", metric: "visitors", by: "total", month: "2026-11" })).toBe("month: readers takes no month");
		expect(error("stats", { source: "rides", metric: "miles", by: "total", year: 2025 })).toBe("year: rides takes no year");
		// Lifting: each metric its split.
		expect(error("stats", { source: "lifting", metric: "focus", by: "day" })).toBe('by: focus answers "group", "region", not "day"');
		expect(error("stats", { source: "lifting", metric: "e1rm", by: "week", period: "last_7_days" })).toBe('period: e1rm answers none, not "last_7_days"');
		// Music, three capabilities: refused naming what the one its sort or metric asks takes, else the source's.
		expect(error("list", { source: "music", sort: "moments", period: "all_time" })).toBe('period: moments answers "this_year", "last_year", none, not "all_time"');
		expect(error("stats", { source: "music", metric: "wrapped", by: "total", month: "2026-03" })).toBe("month: wrapped takes no month");
		expect(error("list", { source: "music", sort: "newest" })).toBe('sort: music answers "top_artists", "top_songs", "top_albums", "moments", "discoveries", "streaks", "obsession", "comebacks", "late_night", not "newest"');
		expect(error("stats", { source: "readers", metric: "visitors", by: "total", period: "last_week" })).toBe('period: readers answers "last_7_days", "last_30_days", "this_month", "this_year", "all_time", none, not "last_week"');
		expect(error("list", { source: "movies", sort: "top" })).toBe('sort: movies answers "newest", not "top"');
		expect(error("list", { source: "movies", sort: "newest", period: "this_year" })).toBe('period: movies answers none, not "this_year"');
		expect(error("stats", { source: "softball", metric: "visitors", by: "total" })).toBe('metric: softball answers "record", "runs", not "visitors"');
		expect(error("stats", { source: "code", metric: "contributions", by: "total", period: "this_year" })).toMatch(/^period: /);
		expect(error("stats", { source: "readers", metric: "visitors", by: "week" })).toBe('by: readers answers "total", "day", not "week"');
		expect(error("stats", { source: "softball", metric: "runs", by: "game" })).toBe('by: runs answers "total", not "game"');
		// A period a code view can't span is its usual weeks.
		expect(REGISTRY.use("stats", { source: "code", metric: "contributions", by: "day", period: "last_7_days" }, TODAY)).toMatchObject({ call: { input: { view: "days", weeks: null } } });
		expect(error("stats", { source: "code", metric: "languages", by: "week" })).toBe('by: languages answers "total", not "week"');
		// A source that doesn't answer the verb isn't one of its sources.
		expect(error("find", { source: "rides", query: "october" })).toMatch(/^source: /);
		expect(error("stats", { source: "movies", metric: "record", by: "total" })).toMatch(/^source: /);
	});
	test("calls stored before the verbs replay as them; the rest as the narrower tool", () => {
		expect(REGISTRY.toolUse({ name: "now_playing", input: {}, id: "a" })).toEqual({ name: "now", input: { source: "music" }, id: "a" });
		expect(REGISTRY.toolUse({ name: "movies", input: { when: "next", limit: 1, film: null } })).toEqual({ name: "now", input: { source: "movies" } });
		expect(REGISTRY.toolUse({ name: "movies", input: { when: "recent", limit: 1, film: null } })).toEqual({ name: "list", input: { source: "movies", sort: "newest", limit: 1 } });
		// A readers trend replays by day, whatever its span groups by; code's weeks no period names, as the usual.
		expect(REGISTRY.toolUse({ name: "readers", input: { view: "trend", period: "all_time", limit: 3 } })).toEqual({ name: "stats", input: { source: "readers", metric: "visitors", by: "day", period: "all_time" } });
		expect(REGISTRY.toolUse({ name: "code", input: { view: "days", measure: "contributions", period: "this_week", weeks: 6 } })).toEqual({ name: "stats", input: { source: "code", metric: "contributions", by: "day" } });
		expect(REGISTRY.toolUse({ name: "code", input: { view: "releases", measure: "contributions", period: "this_week", weeks: null } })).toEqual({ name: "list", input: { source: "code", sort: "newest" } });
		// Every view of the moved four replays as a verb.
		for (const [name, views] of [
			["readers", ["count", "trend", "top"]],
			["code", ["count", "days", "trend", "projects", "languages", "releases"]],
			["softball", ["record", "season", "next", "recent", "runs"]],
		] as const)
			for (const view of views) expect(["now", "list", "stats"], `${name} ${view}`).toContain(REGISTRY.toolUse(REGISTRY.call(name, { view }, TODAY)!)!.name);
		// So does every view of rides, lifting and music's history.
		for (const [name, inputs] of [
			["rides", [{ view: "total" }, { view: "by_day" }, { view: "best" }, { month: "2026-10" }]],
			["lifting", [{ view: "lately" }, { view: "today" }, { view: "session" }, { view: "focus", by: "region" }, { view: "focus", weeks: 4 }, { view: "progress" }, { view: "progress", exercise: "bench" }]],
			["music_wrapped", [{}, { year: 2025 }]],
			["music_moments", [{}, { kinds: ["streaks"] }]],
			["music_stats", [{ metric: "top", kind: "track" }, { metric: "count", kind: "total", year: 2026, month: 3 }]],
		] as const)
			for (const input of inputs) expect(["now", "find", "list", "stats"], `${name} ${JSON.stringify(input)}`).toContain(REGISTRY.toolUse(REGISTRY.call(name, input, TODAY)!)!.name);
		// A number of weeks no period says stays on the narrower lifting tool,
		// one lift over them too; over the default, find.
		const weeks = { view: "progress", exercise: null, weeks: 12, by: null };
		expect(REGISTRY.toolUse({ name: "lifting", input: weeks })).toEqual({ name: "lifting", input: { view: "progress", exercise: null, weeks: 12, by: null } });
		expect(REGISTRY.toolUse({ name: "lifting", input: { ...weeks, view: "focus", weeks: 8 } })).toEqual({ name: "lifting", input: { view: "focus", exercise: null, weeks: 8, by: null } });
		expect(REGISTRY.toolUse({ name: "lifting", input: { ...weeks, exercise: "bench", weeks: 52 } })).toEqual({ name: "lifting", input: { view: "progress", exercise: "bench", weeks: 52, by: null } });
		expect(REGISTRY.use("lifting", { view: "focus", exercise: null, weeks: 8, by: null }, TODAY)).toMatchObject({ call: { input: { view: "focus", weeks: 8 } } });
		expect(REGISTRY.use("lifting", { view: "lately", exercise: null, weeks: null, by: null }, TODAY)).toMatchObject({ error: expect.stringContaining('; ask it as stats({"source":"lifting","metric":"workouts","by":"day"})') });
		// music_stats keeps first, last and one artist or song's; everything's top or count replays as a verb.
		const first = { metric: "first", kind: "artist", year: null, month: null, artist: "The Shins", track: null, limit: 5 };
		expect(REGISTRY.toolUse({ name: "music_stats", input: first })).toEqual({ name: "music_stats", input: first });
		expect(REGISTRY.use("music_stats", first, TODAY)).toMatchObject({ call: { name: "music_stats" } });
		// A moved view is refused with where it went.
		expect(REGISTRY.use("lifting", { view: "today" }, TODAY)).toMatchObject({ error: expect.stringContaining('; ask it as now({"source":"lifting"})') });
		expect(REGISTRY.use("lifting", { view: "bogus" }, TODAY)).toMatchObject({ error: expect.not.stringContaining("ask it as") });
		// A capability with no tool of its own isn't one.
		for (const name of ["movies", "readers", "code", "softball", "rides", "music_wrapped", "music_moments"]) expect(REGISTRY.use(name, {}, TODAY)).toBeNull();
	});
	test("a call as it's stored (its nulls left out) replays as the verb the model made", () => {
		const stored = (name: string, input: Record<string, unknown>) => turnRecord("q", [{ calls: [(REGISTRY.use(name, input, TODAY, "x") as { call: ToolCall }).call], results: [] }], "a").rounds[0]!.calls[0]!;
		for (const [tool, input] of [
			["stats", { source: "lifting", metric: "focus", by: "group" }],
			["stats", { source: "lifting", metric: "e1rm", by: "week" }],
			["find", { source: "lifting", query: "Bench Press" }],
			["stats", { source: "music", metric: "wrapped", by: "total", period: "this_year" }],
			["stats", { source: "music", metric: "plays", by: "total", period: "all_time" }],
			["list", { source: "music", sort: "top_songs", period: "all_time", limit: 5 }],
			["list", { source: "music", sort: "streaks", period: "this_year", limit: 3 }],
		] as const)
			expect(REGISTRY.toolUse(stored(tool, input)), JSON.stringify(input)).toEqual({ name: tool, input, id: "x" });
	});
	test("a limit a source can't give: lifting's one workout refused, softball's games clamped", () => {
		expect(REGISTRY.use("list", { source: "lifting", sort: "newest", limit: 2 }, TODAY)).toEqual({ error: "limit: lifting answers 1, its newest workout, not 2" });
		expect(REGISTRY.use("list", { source: "softball", sort: "newest", limit: 15 }, TODAY)).toMatchObject({ call: { name: "softball", input: { view: "recent", limit: 10 } } });
	});
	test("site: writing and quote are its views, in as their capability's call and back, as stored calls replay", () => {
		const read = { name: "writing", input: { question: "how it works", posts: ["subhumans"] }, id: "w" };
		const shown = { name: "quote", input: { quotes: [{ post: "subhumans", text: "" }] } };
		expect(REGISTRY.toolUse(read)).toEqual({ name: "site", input: { view: "writing", ...read.input }, id: "w" });
		expect(REGISTRY.toolUse(shown)).toEqual({ name: "site", input: { view: "quote", ...shown.input } });
		expect(REGISTRY.use("site", { view: "writing", ...read.input }, TODAY, "w")).toEqual({ call: read });
		expect(REGISTRY.use("site", { view: "quote", ...shown.input, preset: "night" }, TODAY)).toEqual({ call: shown });
		// A view's own fields still have to fit it, and a view by its old tool name is no tool.
		expect(REGISTRY.use("site", { view: "quote", quotes: [] }, TODAY)).toMatchObject({ error: expect.stringMatching(/^quotes: /) });
		expect(REGISTRY.use("writing", read.input, TODAY)).toBeNull();
	});
	test("posts: the newest by kind is list, a topic find, and back; stored calls replay as them", () => {
		const cases: [string, Record<string, unknown>, ToolCall][] = [
			["list", { source: "posts", sort: "newest", limit: 3 }, { name: "posts", input: { query: "", kind: "any", sort: "newest", limit: 3 } }],
			["list", { source: "posts", sort: "newest_posts", limit: 1 }, { name: "posts", input: { query: "", kind: "txt", sort: "newest", limit: 1 } }],
			["list", { source: "posts", sort: "newest_demos", limit: 1 }, { name: "posts", input: { query: "", kind: "demo", sort: "newest", limit: 1 } }],
			["find", { source: "posts", query: "dashboards" }, { name: "posts", input: { query: "dashboards", kind: "any", sort: "relevance", limit: 3 } }],
		];
		for (const [verb, args, want] of cases) {
			const u = REGISTRY.use(verb, args, TODAY);
			expect(u).toEqual({ call: want });
			expect(REGISTRY.toolUse(want)).toEqual({ name: verb, input: args });
		}
		// A limit past five is five; posts has no tool of its own.
		expect(REGISTRY.use("list", { source: "posts", sort: "newest", limit: 12 }, TODAY)).toMatchObject({ call: { input: { limit: 5 } } });
		expect(REGISTRY.use("posts", { query: "dashboards" }, TODAY)).toBeNull();
		// Stored before: a topic as find, whatever its kind or order; none as list.
		expect(REGISTRY.toolUse({ name: "posts", input: { query: "webgl", kind: "demo", sort: "newest", limit: 2 } })).toEqual({ name: "find", input: { source: "posts", query: "webgl" } });
		expect(REGISTRY.toolUse({ name: "posts", input: { query: "", kind: "txt", sort: "relevance", limit: 2 } })).toEqual({ name: "list", input: { source: "posts", sort: "newest_posts", limit: 2 } });
	});
	test("each verb's description is its sentence and a line a source; its enum only the sources that answer it", () => {
		const tool = (name: string) => REGISTRY.tools(TODAY).find((t) => t.name === name)!;
		const sources = (name: string) => (tool(name).input_schema.properties as { source: { enum: string[] } }).source.enum;
		expect(sources("now")).toEqual(["music", "lifting", "movies", "softball"]);
		expect(sources("find")).toEqual(["lifting", "movies", "posts"]);
		expect(sources("list")).toEqual(["rides", "music", "lifting", "code", "movies", "softball", "posts", "readers"]);
		expect(sources("stats")).toEqual(["rides", "music", "lifting", "code", "softball", "readers"]);
		// Several capabilities a source: a line each.
		expect(tool("stats").description).toMatch(/\nmusic: wrapped: .+\nmusic: plays total: .+; metric plays; by total; period .+; month; year \(/);
		// A closed arg's enum is what its sources take, and each source's line says its own.
		const enumOf = (name: string, arg: string) => (tool(name).input_schema.properties as Record<string, { enum?: string[] }>)[arg]!.enum;
		expect(enumOf("list", "sort")).toEqual(["top", "top_artists", "top_songs", "top_albums", "moments", "discoveries", "streaks", "obsession", "comebacks", "late_night", "newest", "newest_posts", "newest_demos"]);
		expect(enumOf("stats", "metric")).toEqual(["miles", "wrapped", "plays", "workouts", "focus", "e1rm", "contributions", "active_days", "languages", "record", "runs", "visitors"]);
		expect(enumOf("stats", "by")).toEqual(["total", "day", "week", "group", "region", "game"]);
		expect(tool("stats").description).toContain("softball: ");
		expect(tool("stats").description).toMatch(/\nreaders: .+; metric visitors; by total\|day; period last_7_days\|.+ \("how many people read your site this month\?"\)/);
		const lines = tool("now").description.split("\n");
		expect(lines[0]).toBe("What's on now or next in one of Tristan's sources.");
		expect(lines.slice(1).map((l) => l.split(":")[0])).toEqual(sources("now"));
		expect(lines[1]).toMatch(/^music: .+ \("what are you listening to\?"\)$/);
		expect(tool("find").description).toContain("movies: whether he's seen a film at AMC");
	});
	test("run refuses a call that doesn't fit", async () => {
		await expect(REGISTRY.run({ name: "rides", input: { view: "chart" } }, { load: src, today: TODAY })).rejects.toThrow();
	});
	test("a tool line shows only what differs from the defaults", () => {
		const args = (input: Record<string, unknown>) => REGISTRY.args(REGISTRY.call("rides", input, TODAY)!, TODAY);
		expect(args({})).toEqual({});
		expect(args({ month: "2026-11" })).toEqual({ month: "2026-11" });
		expect(args({ view: "by_day" })).toEqual({ view: "by_day" });
	});
	test("an invalid call from a model is dropped before anything runs", async () => {
		const model = calling({ name: "stats", input: { source: "rides", metric: "miles", by: "total", month: "1999-13" } });
		const ev = await all(ask("rides in 1999?", src, { today: TODAY, model }));
		expect(ev.some((e) => e.type === "tool")).toBe(false);
		expect(ev.find((e) => e.type === "widget")).toMatchObject({ kind: "topics", data: { missing: {} } });
	});
	test("two calls to one tool with different args both run and both render", async () => {
		const miles = { source: "rides", metric: "miles", by: "total" };
		const model = calling({ name: "stats", input: { ...miles, month: "2026-11" } }, { name: "stats", input: { ...miles, month: "2026-10" } });
		const ev = await all(ask("october or november?", src, { today: TODAY, model }));
		const tools = ev.filter((e) => e.type === "tool" && e.state === "done");
		expect(tools.map((t) => t.type === "tool" && t.args)).toEqual([{ month: "2026-11" }, { month: "2026-10" }]);
		const widgets = ev.filter((e) => e.type === "widget");
		expect(widgets.map((w) => w.type === "widget" && (w.data as { title: string }).title)).toEqual([
			"bay wheels · November 2026",
			"bay wheels · October 2026",
		]);
		// Still one sticker per answer.
		expect(ev.filter((e) => e.type === "doodle")).toHaveLength(1);
	});
	test("view by_day shows the last 7 days as a list", async () => {
		const model = calling({ name: "stats", input: { source: "rides", metric: "miles", by: "day" } });
		const ev = await all(ask("this week, by day", src, { today: TODAY, model }));
		expect(ev.find((e) => e.type === "tool")).toMatchObject({ name: "rides", args: { view: "by_day" } });
		const w = ev.find((e) => e.type === "widget");
		expect(w).toMatchObject({ kind: "list", v: 1, data: { name: "bike", title: "bay wheels · last 7 days" } });
		// The log has no rows between Nov 30 and Dec 11, so Dec 11's riding
		// covers all of it: one entry, not six days off.
		expect((w as { data: { items?: unknown[] } }).data.items).toEqual([{ label: "Dec 1–11", value: "12.3 mi", detail: "11 days" }]);
	});
	test("the template follows the input, like the card", async () => {
		const text = async (input: Record<string, unknown>, csv = CSV) =>
			(await REGISTRY.run(REGISTRY.call("rides", input, TODAY)!, { load: memoryLoader(() => "", { rpc: rideStub(csv) }), today: TODAY })).text;
		expect(await text({})).toBe("I've ridden 552.3 miles on Bay Wheels bikes over 125 rides.");
		// No snapshot Oct 2–31 and the totals moved by Nov 1: the figure starts Oct 2, and says so.
		expect(await text({ month: "2026-11" })).toBe(
			"I can't count November 2026 exactly: my log has a gap across its start. From October 2 to November 30, 2026 I rode 60.0 miles over 30 rides.",
		);
		// by_day is the last 7 days, whatever the month, as its list is. The
		// log skips Dec 1–10, so Dec 11's row covers them, and says so.
		const gap = "My log has no record for Dec 1–10, so Dec 1–11 is counted together.";
		expect(await text({ view: "by_day" })).toBe(`In the last 7 days I rode 12.3 miles over 5 rides, all on Dec 1–11. ${gap}`);
		expect(await text({ month: "2026-11", view: "by_day" })).toBe(`In the last 7 days I rode 12.3 miles over 5 rides, all on Dec 1–11. ${gap}`);
		const daily = CSV.replace("2026-12-11,125,552.3", "2026-12-10,120,540.0,214400\n2026-12-11,125,552.3");
		expect(await text({ view: "by_day" }, daily)).toBe("In the last 7 days I rode 12.3 miles over 5 rides, all on Dec 11.");
		expect(await text({ view: "by_day" }, daily.replace("2026-12-11,125,", "2026-12-11,121,"))).toBe(
			"In the last 7 days I rode 12.3 miles over 1 ride, all on Dec 11.",
		);
		const two = CSV.replace("2026-12-11,125,552.3", "2026-12-10,124,550.0,217000\n2026-12-11,125,552.3");
		expect(await text({ view: "by_day" }, two)).toBe(
			"In the last 7 days I rode 12.3 miles over 5 rides, the most on Dec 1–10 with 10.0 miles. My log has no record for Dec 1–9, so Dec 1–10 is counted together.",
		);
		expect(await text({ view: "by_day" }, "date,rides,distance,duration\n2026-11-01,100,500.0,200000\n2026-12-11,100,500.0,200000\n")).toBe(
			"I haven't ridden in the last 7 days.",
		);
	});
});

describe("suggestions", () => {
	test("offered interleaved, help last, with stable ids", () => {
		expect(REGISTRY.suggestions.map((s) => s.id)).toEqual(["rides.lifetime", "music.now", "music.wrapped", "lifting.gym", "code.week", "movies.next", "softball.season", "posts.latest", "about.work", "cursive.best", "rides.last_month", "help"]);
	});
	test("every suggestion id resolves to a fixed step, and every next id is a suggestion", () => {
		for (const s of REGISTRY.suggestions) {
			const step = REGISTRY.suggestion(s.label, TODAY);
			expect(step?.id).toBe(s.id);
		}
		expect(REGISTRY.suggestion("how much did you ride last month?", TODAY)).toEqual({
			id: "rides.last_month",
			calls: [{ name: "rides", input: { period: "all_time", month: "2026-11", view: "total" } }],
		});
		for (const c of REGISTRY.capabilities) for (const id of c.next ?? []) expect(REGISTRY.suggestions.some((s) => s.id === id)).toBe(true);
	});
	test("a registry with a next id that doesn't resolve, or a duplicate id, won't load", () => {
		const base = { topic: "t", hint: "h", tree: { name: "t", emoji: "•", brief: "b" }, description: "d", input: z.object({}).strict(), trust: "own" as const, sources: [], run: () => 1, toModel: () => 1, facts: () => [], toText: () => "", toWidget: () => null };
		expect(() => defineRegistry([defineCapability({ ...base, name: "a", suggestions: [{ id: "a.x", label: "a?", input: {} }], next: ["nope"] })])).toThrow();
		expect(() =>
			defineRegistry([
				defineCapability({ ...base, name: "a", suggestions: [{ id: "x", label: "a?", input: {} }] }),
				defineCapability({ ...base, name: "b", suggestions: [{ id: "x", label: "b?", input: {} }] }),
			]),
		).toThrow();
	});
	test("a second tool for a topic (partOf): no suggestion needed, not a topic of its own, a follow-up target", () => {
		const base = { topic: "t", hint: "h", tree: { name: "t", emoji: "•", brief: "b" }, description: "d", trust: "own" as const, sources: [], run: () => 1, toModel: () => 1, facts: () => [], toText: () => "", toWidget: () => null };
		const read = defineCapability({
			...base,
			name: "read",
			partOf: "a",
			input: z.object({ which: z.string() }).strict(),
			suggestions: [],
			templates: [{ id: "read.one", parse: (q) => (q === "read one" ? { which: "one" } : null) }],
		});
		const a = defineCapability({
			...base,
			name: "a",
			input: z.object({}).strict(),
			suggestions: [{ id: "a.x", label: "a?", input: {} }],
			followups: () => [{ label: "read one", tool: "read", input: { which: "one" } }, { label: "read two", tool: "read", input: { which: "two" } }],
		});
		const reg = defineRegistry([a, read]);
		expect(reg.topical.map((c) => c.name)).toEqual(["a"]);
		expect(reg.tree().items.map((i) => i.name)).toEqual(["t"]);
		expect(reg.tools(TODAY).map((t) => t.name)).toContain("read");
		// A label for another tool's template: offered only when it parses to that call.
		expect(reg.followups([{ call: { name: "a", input: {} } }], TODAY).map((f) => f.label)).toEqual(["read one"]);
		// partOf must name a topic, and without it a capability needs a suggestion.
		expect(() => defineRegistry([a, defineCapability({ ...read, partOf: "nope" })])).toThrow();
		expect(() => defineRegistry([a, defineCapability({ ...read, partOf: undefined })])).toThrow();
	});
});

test("a new capability is one module: registered, it's a tool, a suggestion, a link and an answer", async () => {
	const coffee = defineCapability({
		name: "coffee",
		topic: "his coffee",
		hint: "how many coffees I've had",
		tree: { name: "coffee", emoji: "☕", brief: "cups today" },
		description: "How many coffees Tristan has had today.",
		input: z.object({ size: z.enum(["cup", "pot"]).default("cup") }).strict(),
		trust: "own",
		sources: [],
		run: ({ size }) => (size === "pot" ? 0.5 : 3),
		toModel: (n) => ({ n }),
		facts: (n) => (n === null ? [] : [n]),
		toText: (n, { size }) => `I've had ${n} ${size}s today.`,
		toWidget: (n) => (n === null ? null : stat.make({ name: "coffee", title: "coffee · today", value: n, display: String(n) })),
		sticker: "mug",
		suggestions: [{ id: "coffee.today", label: "how much coffee?", input: {} }],
		next: ["coffee.today"],
	});
	const reg = defineRegistry([coffee]);
	expect(reg.tools(TODAY).map((t) => t.name)).toEqual(["coffee", "decline"]);
	expect(reg.suggestions.map((s) => s.id)).toEqual(["coffee.today", "help"]);
	const open = await all(opening(reg));
	const heading = open.find((e) => e.type === "heading") as HeadingEvent;
	expect(heading.runs.map((r) => r.text).join("")).toBe("Hi, I'm an uploaded copy of Tristan. So far I know one thing about him: his coffee.");
	const ev = await all(ask("How much coffee", src, { today: TODAY, registry: reg }));
	expect(ev.map((e) => e.type)).toEqual(["start", "tool", "tool", "widget", "doodle", "text", "suggest", "done"]);
	expect(ev[5]).toMatchObject({ delta: "I've had 3 cups today." });
	// Its one question asked, only help is left to offer.
	expect(ev[6]).toMatchObject({ items: [{ id: "help" }] });
	expect(ev[4]).toMatchObject({ sticker: "mug" });
	const help = await all(ask("help", src, { today: TODAY, registry: reg }));
	expect(help.find((e) => e.type === "text")).toMatchObject({ delta: HELP_TEXT });
	expect(help.find((e) => e.type === "widget")).toMatchObject({
		kind: "topics",
		data: { items: [{ name: "coffee", emoji: "☕", brief: "cups today", ask: "how much coffee?" }], known: 1 },
	});
	const model = calling({ name: "coffee", input: { size: "pot" } });
	const typed = await all(ask("a pot?", src, { today: TODAY, registry: reg, model }));
	expect(typed.find((e) => e.type === "tool")).toMatchObject({ name: "coffee", args: { size: "pot" } });
});

test("the site's opening and help copy, derived, read as before", async () => {
	const open = await all(opening());
	expect((open[1] as HeadingEvent).runs.map((r) => r.text).join("")).toBe(
		"Hi, I'm an uploaded copy of Tristan. So far I know eight things about him: his bike rides, what he's listening to, how his lifting is going, how much he's been coding, the movies he sees, his softball team, what he's written and where he's eaten.",
	);
	const help = await all(ask("help", src, { today: TODAY }));
	expect(help.map((e) => e.type)).toEqual(["start", "text", "widget", "suggest", "done"]);
	expect(help[1]).toMatchObject({ delta: HELP_TEXT });
	const tree = help[2] as WidgetEvent;
	expect(tree).toMatchObject({ kind: "topics", v: 1 });
	expect(tree.tool).toBeUndefined();
	expect(tree.data).not.toHaveProperty("missing");
	expect(tree.text).toBe(
		"What I know so far: rides, Bay Wheels trips, miles, best days; music, Spotify: now playing, top artists; lifting, Hevy workouts, muscles, bests; code, GitHub activity and projects; movies, AMC tickets, seen and upcoming; softball, Volo seasons, games, record; writing, posts, essays, most read; places, restaurant reviews on Cursive; theme, page colors and prompt: presets, or describe a look. uploading · 8 things so far, plus the paint",
	);
});

describe("the topics tree (help and the shrug)", () => {
	const data = () => REGISTRY.tree();

	test("every topic, in the registry's order, then the paint, which isn't counted", () => {
		const d = data();
		expect(d.items.map((i) => i.name)).toEqual(["rides", "music", "lifting", "code", "movies", "softball", "writing", "places", "theme"]);
		expect(d.known).toBe(REGISTRY.topical.length);
		expect(d.known).toBe(8);
		expect(d.plus).toBe("the paint");
		expect(d.items.at(-1)).toMatchObject({ name: "theme", emoji: "🎨", ask: "switch to night" });
	});

	test("every topical capability has a line: one word, an emoji, a brief that isn't its question", () => {
		for (const c of REGISTRY.topical) {
			expect(c.tree, c.name).toBeDefined();
			expect(c.tree!.name, c.name).toMatch(/^[a-z]{1,16}$/);
			expect(c.tree!.emoji.length, c.name).toBeGreaterThan(0);
			expect(c.tree!.brief.length, c.name).toBeGreaterThan(0);
			expect(c.tree!.brief, c.name).not.toContain("?");
		}
		const names = data().items.map((i) => i.name);
		expect(new Set(names).size).toBe(names.length);
	});

	test("each line's question answers for free (no model): a suggestion or a template", () => {
		for (const i of data().items) expect(REGISTRY.isSuggestion(i.ask, TODAY), i.ask).toBe(true);
		// The opening's link for each topic, unless the capability names a better one.
		expect(data().items.find((i) => i.name === "rides")!.ask).toBe("how far have you biked?");
		expect(data().items.find((i) => i.name === "code")!.ask).toBe("what have you been coding on lately?");
	});

	test("its data fits topics@1", () => {
		expect(() => topics.schema.parse(data())).not.toThrow();
		expect(() => topics.schema.parse({ missing: { slug: "favorite-color" }, ...data() })).not.toThrow();
	});

	test("a registry won't load with a topic missing its line, or a line that isn't one word", () => {
		const base = { topic: "t", hint: "h", description: "d", input: z.object({}).strict(), trust: "own" as const, sources: [], run: () => 1, toModel: () => 1, facts: () => [], toText: () => "", toWidget: () => null };
		const sug = [{ id: "a.x", label: "a?", input: {} }];
		expect(() => defineRegistry([defineCapability({ ...base, name: "a", suggestions: sug })])).toThrow("no tree line");
		expect(() => defineRegistry([defineCapability({ ...base, name: "a", suggestions: sug, tree: { name: "two words", emoji: "•", brief: "b" } })])).toThrow("one word");
		// An effect's line is listed after the topics, not counted, and needs its question and what it adds.
		const paint = { ...base, name: "paint", effect: "view" as const, suggestions: [] };
		const a = defineCapability({ ...base, name: "a", suggestions: sug, tree: { name: "a", emoji: "•", brief: "b" } });
		expect(() => defineRegistry([a, defineCapability({ ...paint, tree: { name: "paint", emoji: "🎨", brief: "b" } })])).toThrow("ask and plus");
		const reg = defineRegistry([defineCapability({ ...paint, tree: { name: "paint", emoji: "🎨", brief: "b", ask: "paint it", plus: "the paint" } }), a]);
		expect(reg.tree()).toEqual({
			items: [
				{ name: "a", emoji: "•", brief: "b", ask: "a?" },
				{ name: "paint", emoji: "🎨", brief: "b", ask: "paint it" },
			],
			known: 1,
			plus: "the paint",
		});
		// An effect without a line isn't listed (the prompt line).
		expect(defineRegistry([a]).tree()).toEqual({ items: [{ name: "a", emoji: "•", brief: "b", ask: "a?" }], known: 1 });
	});

	test("the shrug's 404 names what was asked, as a slug, or says it plainly", async () => {
		const shrugWith = async (subject?: string) => {
			const model = declining(subject);
			const ev = await all(ask("what's your favorite color?", src, { today: TODAY, model }));
			return ev.find((e) => e.type === "widget") as WidgetEvent;
		};
		const named = await shrugWith("favorite-color");
		expect(named.data).toMatchObject({ missing: { slug: "favorite-color" }, known: 8 });
		expect(named.text).toStartWith("404 favorite-color not found. That part of me hasn't uploaded yet. What I know so far: rides,");
		const plain = await shrugWith("");
		expect(plain.data).toMatchObject({ missing: {} });
		expect(plain.text).toStartWith("404 · that part of me hasn't uploaded yet. What I know so far:");
	});

	test("slugOf: one to three plain words, or nothing", () => {
		expect(slugOf("favorite-color")).toBe("favorite-color");
		expect(slugOf(" Favorite Color ")).toBe("favorite-color");
		expect(slugOf("high_school")).toBe("high-school");
		expect(slugOf("")).toBeUndefined();
		expect(slugOf(undefined)).toBeUndefined();
		expect(slugOf("one-two-three-four")).toBeUndefined();
		expect(slugOf("one-two-three")).toBe("one-two-three");
		expect(slugOf("<script>")).toBeUndefined();
		expect(slugOf("café")).toBeUndefined();
		expect(slugOf("a".repeat(40))).toBeUndefined();
		// Each word starts with a letter: no phone numbers, no digits-first words.
		expect(slugOf("415-555-0199")).toBeUndefined();
		expect(slugOf("2fa-code")).toBeUndefined();
		expect(slugOf("mp3-player")).toBe("mp3-player");
		expect(topics.schema.safeParse({ missing: { slug: "415-555-0199" }, items: [{ emoji: "•", name: "a", brief: "b", ask: "a?" }], known: 1 }).success).toBe(false);
	});
});

describe("what to offer next (registry next)", () => {
	const PREFER = ["rides.lifetime", "music.now", "about.work", "movies.next", "posts.latest"];
	const ran = (name: string, input: Record<string, unknown>) => [{ call: REGISTRY.call(name, input, TODAY)! }];
	const labels = (r: { label: string }[]) => r.map((x) => x.label);
	const topicOf = (label: string) => {
		const f = REGISTRY.suggestion(label, TODAY);
		return f && "calls" in f ? f.calls[0]!.name : "help";
	};

	test("after the bike chip: mostly bike questions, then other topics, never the one asked", () => {
		const next = labels(REGISTRY.next(ran("rides", {}), TODAY, [], PREFER));
		expect(next).toEqual(["how much did you ride this week?", "how much did you ride last month?", "what was your best day ever?", "what are you listening to?", "what do you do?"]);
		expect(next).not.toContain("how far have you biked?");
		expect(next.slice(0, 3).map(topicOf)).toEqual(["rides", "rides", "rides"]);
	});

	test("never a question asked earlier in the conversation, typed or clicked", () => {
		const before = ["how much did you ride this week?", "what are you listening to?"].map((q) => (REGISTRY.suggestion(q, TODAY) as { calls: [never] }).calls[0]);
		const next = labels(REGISTRY.next(ran("rides", {}), TODAY, before, PREFER));
		expect(next).not.toContain("how much did you ride this week?");
		expect(next).not.toContain("what are you listening to?");
		expect(next).not.toContain("how far have you biked?");
		expect(next).toHaveLength(5);
	});

	test("last month asked by name isn't offered again", () => {
		expect(labels(REGISTRY.next(ran("rides", { month: "2026-11" }), TODAY, [], PREFER))).not.toContain("how much did you ride last month?");
	});

	test("when the topic's questions run out, all of them are other topics'", () => {
		const asked = ["how much did you ride this week?", "how much did you ride last month?", "what was your best day ever?"];
		const before = asked.map((q) => (REGISTRY.suggestion(q, TODAY) as { calls: [never] }).calls[0]);
		const next = REGISTRY.next(ran("rides", {}), TODAY, before, PREFER);
		expect(next.map((n) => topicOf(n.label)).filter((t) => t === "rides")).toEqual([]);
		expect(next).toHaveLength(5);
	});

	test("movies and the gym have deeper questions of their own", () => {
		expect(labels(REGISTRY.next(ran("movies", { when: "next" }), TODAY, [], PREFER)).slice(0, 2)).toEqual(["what movies have you seen lately?", "what's the last movie you saw?"]);
		expect(labels(REGISTRY.next(ran("lifting", { view: "lately" }), TODAY, [], PREFER)).slice(0, 3)).toEqual([
			"what are you doing at the gym today?",
			"what have you been training?",
			"how are your lifts going?",
		]);
		expect(labels(REGISTRY.next(ran("code", { measure: "contributions", period: "this_week" }), TODAY, [], PREFER)).slice(0, 2)).toEqual([
			"have you been coding every day lately?",
			"what have you been coding on lately?",
		]);
	});

	test("nothing run: the topics' questions in the preferred order; every offer is free", () => {
		const first = REGISTRY.next([], TODAY, [], PREFER);
		expect(first.map((n) => n.id)).toEqual(PREFER);
		for (const r of [ran("rides", {}), ran("movies", { when: "recent" }), ran("writing", { question: "work", posts: ["about-me"] }), ran("code", { measure: "contributions", period: "this_week" }), ran("lifting", { view: "today" })])
			for (const n of REGISTRY.next(r, TODAY, [], PREFER)) expect(REGISTRY.isSuggestion(n.label, TODAY)).toBe(true);
	});
});

// Strict tool use compiles every strict tool's schema into one grammar per
// request. The documented limits, summed across strict tools: 20 tools, 24
// optional parameters, 16 union-typed ones (anyOf, or a type list). An
// unpublished limit on the compiled grammar's size sits under those: on
// 2026-12-18 every tool was strict (19 tools, 12 unions, no optional ones)
// and every model turn was a 400, "the compiled grammar is too large". The
// ceilings here keep a wide margin under both. Raising one needs a check
// against the live API first (a deploy and a production smoke), not only
// this test.
test("the strict tools stay well inside the structured-output limits", () => {
	const strict = REGISTRY.tools(TODAY).filter((t) => t.strict);
	let unions = 0;
	let optional = 0;
	let enums = 0;
	const keywords = new Set<string>();
	const walk = (n: unknown): void => {
		if (Array.isArray(n)) return n.forEach(walk);
		if (!n || typeof n !== "object") return;
		const o = n as Record<string, unknown>;
		for (const k of Object.keys(o)) keywords.add(k);
		if (Array.isArray(o.anyOf) || Array.isArray(o.oneOf) || Array.isArray(o.type)) unions++;
		if (Array.isArray(o.enum)) enums += o.enum.length;
		if (o.properties && typeof o.properties === "object") {
			const required = new Set((o.required as string[] | undefined) ?? []);
			for (const k of Object.keys(o.properties)) if (!required.has(k)) optional++;
			Object.values(o.properties).forEach(walk);
		}
		for (const [k, v] of Object.entries(o)) if (k !== "properties" && k !== "enum") walk(v);
	};
	for (const t of strict) walk(t.input_schema);
	expect(strict.map((t) => t.name)).toEqual(["decline", "find", "list", "now", "stats"]);
	expect(unions).toBeLessThanOrEqual(8);
	expect(optional).toBeLessThanOrEqual(12);
	// About 30% over what they were when the verbs went strict (70 values, 2,942 bytes).
	expect(enums).toBeLessThanOrEqual(90);
	expect(JSON.stringify(strict.map((t) => t.input_schema)).length).toBeLessThanOrEqual(3800);
	// Only keywords strict tool use takes, and none it would compile into a
	// regex (`pattern`, `format`): bounds and patterns are zod's, at parse.
	expect([...keywords].filter((k) => !["type", "enum", "description", "properties", "required", "additionalProperties", "items", "anyOf"].includes(k))).toEqual([]);
});
