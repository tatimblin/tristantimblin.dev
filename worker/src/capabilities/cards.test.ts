// Every source draws card@1, theme@2 or topics@1 and nothing else: every
// widget each capability's views make, late ones too, every moment the
// live feed keeps, and the fixed answers' tree, each one the protocol's
// check reads (its defaults, a figure's `exact`, filled in). The old kinds
// stay readable (CARDS, upgrade()), but no tool sends one.
// ~/.claude/plans/blocks-impl.md, PR 3.

import { readFileSync } from "node:fs";
import { describe, expect, test } from "bun:test";
import type { Widget } from "@whois/chat-protocol/cards";
import { checkEvent, type AskEvent } from "@whois/chat-protocol/events";
import { REGISTRY } from ".";
import { ask } from "../core/ask";
import { releaseMoment, workoutMoment } from "../live/core";
import { testLoader } from "../../test-support/data-stub";

const TODAY = "2026-12-12";
const INDEX = readFileSync(new URL("../../../src/data/posts.json", import.meta.url), "utf8");
const load = testLoader({ today: TODAY, text: (name) => (name === "posts.json" ? INDEX : "") });

/** The kinds a source may draw. */
const DRAWN = ["card@1", "theme@2", "topics@1"];

/** Each capability's views, as the model calls them. */
const VIEWS: Record<string, Record<string, unknown>[]> = {
	rides: [
		{ verb: "stats", metric: "miles", by: "total" },
		{ verb: "stats", metric: "miles", by: "total", month: "2026-11" },
		{ verb: "stats", metric: "miles", by: "total", month: "2025-06" },
		{ verb: "stats", metric: "miles", by: "day" },
		{ verb: "list", sort: "top" },
		{ verb: "list", sort: "top", month: "2026-10" },
	],
	now_playing: [{ verb: "now" }],
	music_wrapped: [{ verb: "stats", metric: "wrapped", by: "total" }],
	music_stats: [
		{ verb: "list", sort: "top_songs", year: 2025 },
		{ verb: "stats", metric: "plays", by: "total", month: "2026-03" },
	],
	music_moments: [{ verb: "list", sort: "moments" }],
	lifting: [
		{ verb: "stats", metric: "workouts", by: "day" },
		{ verb: "stats", metric: "focus", by: "group" },
		{ verb: "stats", metric: "e1rm", by: "week" },
		{ verb: "list", sort: "newest" },
		{ verb: "find", query: "bench" },
		{ verb: "now" },
	],
	code: [
		{ verb: "stats", metric: "contributions", by: "total", period: "this_week" },
		{ verb: "stats", metric: "contributions", by: "day" },
		{ verb: "stats", metric: "contributions", by: "week" },
		{ verb: "stats", metric: "languages", by: "total" },
		{ verb: "list", sort: "top" },
		{ verb: "list", sort: "newest" },
	],
	movies: [{ verb: "now" }, { verb: "list", sort: "newest" }, { verb: "find", query: "Avatar" }, { verb: "find", query: "dune" }],
	softball: [
		{ verb: "stats", metric: "record", by: "total" },
		{ verb: "stats", metric: "record", by: "game", period: "this_season" },
		{ verb: "stats", metric: "record", by: "game" },
		{ verb: "stats", metric: "runs", by: "total" },
		{ verb: "now" },
		{ verb: "list", sort: "newest" },
	],
	posts: [{ query: "dashboards" }, { sort: "newest", limit: 3 }, { kind: "demo", sort: "newest", limit: 1 }],
	writing: [{ question: "", posts: ["subhumans"] }],
	quote: [{ quotes: [{ post: "no-honey-we-have-a-dashboard-at-home", text: "" }] }],
	readers: [
		{ verb: "stats", metric: "visitors", by: "total" },
		{ verb: "stats", metric: "visitors", by: "day", period: "this_year" },
		{ verb: "list", sort: "top", period: "all_time" },
	],
	cursive: [{ about: "places", order: "best" }, { about: "places", order: "newest", limit: 1 }],
	set_theme: [{ preset: "night" }],
};

/** Each widget is a kind a source may draw, and its data what the check reads. */
function expectDrawn(widgets: Widget[], what: string) {
	expect(widgets.length, what).toBeGreaterThan(0);
	for (const w of widgets) {
		expect(DRAWN, `${what}: ${w.kind}@${w.v}`).toContain(`${w.kind}@${w.v}`);
		const e = { type: "widget" as const, id: "w1", status: "ready" as const, ...w };
		expect(checkEvent(e)).toMatchObject(e);
	}
}

describe("every source draws only card@1, theme@2 or topics@1", () => {
	test("every capability has its views here", () => {
		expect(Object.keys(VIEWS).sort()).toEqual(REGISTRY.capabilities.map((c) => c.name).sort());
	});
	for (const [name, inputs] of Object.entries(VIEWS))
		test(name, async () => {
			const widgets = [];
			for (const input of inputs) {
				const call = REGISTRY.call(name, input, TODAY);
				if (!call) throw new Error(`${name} doesn't parse ${JSON.stringify(input)}`);
				const o = await REGISTRY.run(call, { load, today: TODAY, turn: { ran: [], history: [] } });
				expect(o.ok, JSON.stringify(input)).toBe(true);
				const late = REGISTRY.late([{ call: o.call, ok: o.ok, result: o.result }]);
				widgets.push(...o.widgets, ...(late ? [late.widget] : []));
			}
			expectDrawn(widgets, name);
		});
	test("the moments: a workout and a release", () => {
		const legs = { day: TODAY, title: null, endedMinutesAgo: 5, minutes: 41, exercises: 1, workSets: 4, volume: 9000, groups: [{ group: "quadriceps", sets: 4, role: "primary" as const }], lifts: [{ name: "Squat (Barbell)", sets: 4 }], best: null };
		const dotgrid = { date: TODAY, repo: "tatimblin/dotgrid", name: "dotgrid", tag: "v0.1.6", version: "v0.1.6", title: "v0.1.6", url: "https://github.com/tatimblin/dotgrid/releases/tag/v0.1.6", language: null, publishedAt: `${TODAY}T03:00:00.000Z` };
		const moments = [workoutMoment("a", legs, TODAY, 10 * 60_000), releaseMoment(dotgrid, Date.parse(dotgrid.publishedAt) + 60_000)];
		expectDrawn(moments.map((m) => m!.widget), "moments");
	});
	test("the fixed answers: help's tree", async () => {
		const events: AskEvent[] = [];
		for await (const e of ask("help", load, { today: TODAY })) events.push(e);
		expectDrawn(events.flatMap((e) => (e.type === "widget" ? [e as Widget] : [])), "help");
	});
});
