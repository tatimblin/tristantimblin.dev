import { describe, expect, test } from "bun:test";
import { CARDS, type Widget } from "@whois/chat-protocol/cards";
import { frameOf, partOf, rowsOf } from "../../test-support/cards";
import { REGISTRY } from ".";
import { ungrounded } from "../ai/grounding";
import { type Load, memoryLoader } from "../core/source";
import type { ToolCall } from "../core/capability";
import { githubLanguages } from "../sources/github";
import { localDate } from "@whois/domain/time";
import { testLoader } from "../../test-support/data-stub";

/** Runs code on the stand-in Data Worker, as of `today`. */
async function run(input: Record<string, unknown>, today = "2026-12-12") {
	const call = REGISTRY.call("code", input, today);
	if (!call) throw new Error(`doesn't parse: ${JSON.stringify(input)}`);
	return REGISTRY.run(call, { load: testLoader({ today }), today });
}

/** Runs code with `empty` Data Worker tools answering nothing. */
const runEmpty = (input: Record<string, unknown>, empty: string, today = "2026-12-12") =>
	REGISTRY.run(REGISTRY.call("code", input, today)!, { load: testLoader({ today, empty: [empty] }), today });

/** Runs code with no Data Worker at all: every load throws. */
const runUnreachable = (input: Record<string, unknown>, today = "2026-12-12") =>
	REGISTRY.run(REGISTRY.call("code", input, today)!, { load: memoryLoader(() => ""), today });

/** No card, and the model told why (`none`): never a count. */
function expectNone(o: Awaited<ReturnType<typeof run>>, text: string) {
	expect(o.ok).toBe(true);
	expect(o.text).toBe(text);
	expect(o.widgets).toEqual([]);
	expect(JSON.parse(o.content).data).toMatchObject({ card: null, note: expect.stringContaining("No card") });
}

/** The load threw (`null`): it says it can't reach the data, no card. */
function expectUnreachable(o: Awaited<ReturnType<typeof run>>) {
	expect(o.ok).toBe(false);
	expect(o.text).toBe("I can't reach my GitHub log right now.");
	expect(o.widgets).toEqual([]);
}

/** The words are grounded in the facts and the card's own text. */
const grounded = (o: Awaited<ReturnType<typeof run>>) => ungrounded(o.text, [...o.facts, ...o.widgets.map((w) => w.text)]);

describe("code", () => {
	test("this week, partial: contributions so far, the busiest day, a figure", async () => {
		// Saturday Dec 12, 2026: the nightly read has today, barely begun.
		const o = await run({ verb: "stats", metric: "contributions", by: "total", period: "this_week" });
		expect(o.ok).toBe(true);
		expect(o.text).toBe("This week, through Dec 12, I've made 15 contributions.");
		const w = o.widgets[0]!;
		expect(frameOf(w)).toMatchObject({ name: "github", title: "GitHub · this week" });
		expect(partOf(w, "figure")).toMatchObject({
			source: "code",
			value: 15,
			unit: "contributions",
			window: { from: "2026-12-07", to: "2026-12-13", through: "2026-12-12", partial: true, rolling: false },
			stats: [
				{ label: "active days", value: "5" },
				{ label: "busiest day", value: "Dec 7 (5)" },
			],
		});
		expect(partOf(w, "figure")).not.toHaveProperty("compare");
		expect(grounded(o)).toEqual([]);
	});
	test("on Sunday this week isn't over: today is only the nightly read's first hours", async () => {
		const o = await run({ verb: "stats", metric: "contributions", by: "total", period: "this_week" }, "2026-12-13");
		expect(o.text).toBe("This week, through Dec 13, I've made 15 contributions.");
		expect(partOf(o.widgets[0]!, "figure")).toMatchObject({ window: { through: "2026-12-13", partial: true } });
	});
	test("last week, whole: active days, the difference of two sums", async () => {
		const calls: { source: string; tool: string; input: Record<string, unknown> }[] = [];
		const call = REGISTRY.call("code", { verb: "stats", metric: "active_days", by: "total", period: "last_week" }, "2026-12-12")!;
		const o = await REGISTRY.run(call, { load: testLoader({ today: "2026-12-12", calls }), today: "2026-12-12" });
		expect(o.text).toBe("Last week (Nov 30 – Dec 6), I was active on 5 days.");
		expect(frameOf(o.widgets[0]!)).toMatchObject({ title: "GitHub · last week", parts: [{ value: 5, window: { partial: false, through: "2026-12-06" } }] });
		expect(calls.map((c) => c.input.days)).toEqual([1, 13, 6]);
		expect(grounded(o)).toEqual([]);
	});
	test("the last 30 days, rolling: compared with the 30 days before", async () => {
		const o = await run({ verb: "stats", metric: "contributions", by: "total", period: "last_30_days" });
		const d = partOf(o.widgets[0]!, "figure") as { value: number; compare: { label: string; value: number; delta: number }; window: unknown };
		expect(d.window).toMatchObject({ from: "2026-11-12", to: "2026-12-11", rolling: true, partial: false });
		expect(d.compare.label).toBe("the 30 days before");
		expect(d.compare.delta).toBe(d.value - d.compare.value);
		expect(o.text).toStartWith(`In the last 30 days (Nov 12 – Dec 11), I made ${d.value} contributions. That's `);
		expect(grounded(o)).toEqual([]);
	});
	test("the last 7 days end yesterday (today is only begun): the same as the 7 days before", async () => {
		const o = await run({ verb: "stats", metric: "contributions", by: "total", period: "last_7_days" });
		expect(o.text).toBe("In the last 7 days (Dec 5 – Dec 11), I made 15 contributions. That's the same as the 7 days before.");
	});
	test("an empty log: no card, and why", async () => {
		expectNone(await runEmpty({ verb: "stats", metric: "contributions", by: "total", period: "this_week" }, "github.contributions"), "My GitHub log is empty right now.");
	});
	test("no Data Worker: it can't reach it, no card", async () => {
		expectUnreachable(await runUnreachable({ verb: "stats", metric: "contributions", by: "total", period: "last_7_days" }));
	});
	test("no tool of its own (stats and list); a topic with its suggestion and its free questions", () => {
		expect(REGISTRY.tools("2026-12-12").find((t) => t.name === "code")).toBeUndefined();
		expect(REGISTRY.topical.map((c) => c.name)).toContain("code");
		expect(REGISTRY.suggestion("how many GitHub contributions this week?", "2026-12-12")).toEqual({
			id: "code.week",
			calls: [{ name: "code", input: { verb: "stats", metric: "contributions", by: "total", period: "this_week", month: null, year: null } }],
		});
		expect(REGISTRY.suggestion("How many days were you active on GitHub last week?", "2026-12-12")).toMatchObject({ calls: [{ name: "code", input: { verb: "stats", metric: "active_days", by: "total", period: "last_week" } }] });
		for (const [q, input] of [
			["have you been coding every day lately?", DAYS],
			["how much have you coded over the last year?", TREND],
			["what have you been coding on lately?", PROJECTS],
			["what languages do you code in most?", LANGUAGES],
			["what have you shipped lately?", RELEASES],
			["Any new releases?", RELEASES],
		] as const)
			expect(REGISTRY.suggestion(q, "2026-12-12")).toMatchObject({ calls: [{ name: "code", input }] });
		// No period is the usual: a count's this week, the other views' own spans.
		expect(REGISTRY.call("code", { verb: "stats", metric: "contributions", by: "total" }, "2026-12-12")).toEqual(REGISTRY.call("code", { verb: "stats", metric: "contributions", by: "total", period: "this_week" }, "2026-12-12"));
		// Gym metrics, a period not in the vocabulary or a count's, stars, a mix it doesn't answer: not a call.
		for (const bad of [
			{ verb: "stats", metric: "workouts", by: "total" },
			{ verb: "stats", metric: "active_days", by: "total", period: "this_fortnight" },
			{ verb: "stats", metric: "contributions", by: "total", period: "this_year" },
			{ verb: "stats", metric: "active_days", by: "week" },
			{ verb: "stats", metric: "languages", by: "day" },
			{ verb: "list", sort: "stars" },
			{ view: "trend" },
		])
			expect(REGISTRY.call("code", bad, "2026-12-12"), JSON.stringify(bad)).toBeNull();
	});
});

// Each view, as the verbs ask it.
const DAYS = { verb: "stats", metric: "contributions", by: "day" } as const;
const TREND = { verb: "stats", metric: "contributions", by: "week" } as const;
const PROJECTS = { verb: "list", sort: "top" } as const;
const LANGUAGES = { verb: "stats", metric: "languages", by: "total" } as const;
const RELEASES = { verb: "list", sort: "newest" } as const;
const VIEWS = { days: DAYS, trend: TREND, projects: PROJECTS, languages: LANGUAGES, releases: RELEASES };

// The stand-in codes on weekdays (Mon 5, Tue 3, Wed 4, Thu 2, Fri 1), to
// three public repositories (test-support/data-stub.ts GH_REPOS). Friday
// Dec 18, 2026: today's read has Friday's one.
const FRIDAY = "2026-12-18";

async function view(input: Record<string, unknown>, empty: string[] = []) {
	const call = REGISTRY.call("code", input, FRIDAY);
	if (!call) throw new Error(`doesn't parse: ${JSON.stringify(input)}`);
	const calls: { source: string; tool: string; input: Record<string, unknown> }[] = [];
	const o = await REGISTRY.run(call, { load: testLoader({ today: FRIDAY, empty, calls }), today: FRIDAY });
	return { ...o, calls };
}

/** Every card fits its kind's schema, as the page checks it. */
const valid = (ws: Widget[]) => ws.every((w) => CARDS.get(`${w.kind}@${w.v}`)!.schema.safeParse(w.data).success);
const data = <T>(o: { widgets: Widget[] }) => o.widgets[0]!.data as T;
/** The card's part types, as the evals read a card@1. */
const types = (ws: Widget[]) => ws.map((w) => frameOf(w).parts.map((p) => p.type).join("+"));

/** The languages view, the Data Worker's answer `l`. */
const withLanguages = (l: unknown) => {
	const rest = testLoader({ today: FRIDAY });
	const load = ((src: unknown, input: never) => (src === githubLanguages ? Promise.resolve(l) : rest(src as never, input))) as Load;
	return REGISTRY.run(REGISTRY.call("code", LANGUAGES, FRIDAY)!, { load, today: FRIDAY });
};

describe("code views", () => {
	test("each asked as a verb draws its view's card: by day the calendar", async () => {
		for (const [tool, input, kind] of [
			["stats", { metric: "contributions", by: "total", period: "this_week" }, "figure"],
			["stats", { metric: "active_days", by: "day" }, "grid+figure"],
			["stats", { metric: "contributions", by: "week" }, "figure+chart"],
			["stats", { metric: "languages", by: "total" }, "chart"],
			["list", { sort: "top" }, "rows"],
			["list", { sort: "newest", period: "last_30_days" }, "rows"],
		] as const) {
			const u = REGISTRY.use(tool, { source: "code", ...input }, FRIDAY) as { call: ToolCall };
			const o = await view(u.call.input);
			expect(types(o.widgets), JSON.stringify(input)).toEqual([kind]);
		}
	});
	test("days: the last 4 calendar weeks day by day, busier days darker, weekends missed, the streak", async () => {
		const o = await view(DAYS);
		expect(o.calls).toEqual([
			{ source: "github", tool: "days", input: { days: 26 } },
			{ source: "github", tool: "streaks", input: {} },
		]);
		expect(o.text).toBe("I've contributed on GitHub on 20 of the last 26 days, 5 days in a row through Dec 18.");
		expect(types(o.widgets)).toEqual(["grid+figure"]);
		expect(valid(o.widgets)).toBe(true);
		const d = partOf(o.widgets[0]!, "grid");
		expect(frameOf(o.widgets[0]!).title).toBe("GitHub · last 4 weeks");
		expect(d.rows.map((r) => r.label)).toEqual(["Nov 23", "Nov 30", "Dec 7", "Dec 14"]);
		// Quartiles of 5, 3, 4, 2, 1: Monday full, Wednesday 2/3, Tuesday 1/3, Thursday and Friday the faintest.
		expect(d.rows[0]!.cells).toEqual([{ state: "on" }, { state: "on", level: 0.33 }, { state: "on", level: 0.67 }, { state: "on", level: 0 }, { state: "on", level: 0 }, { state: "miss" }, { state: "miss" }]);
		// Today has its contribution; the weekend is to come.
		expect(d.rows[3]!.cells.map((c) => c.state)).toEqual(["on", "on", "on", "on", "on", "future", "future"]);
		expect(d.legend).toEqual([
			{ state: "on", label: "committed" },
			{ state: "miss", label: "nothing" },
		]);
		expect(partOf(o.widgets[0]!, "figure").stats).toEqual([
			{ label: "active days", value: "20 of 26" },
			{ label: "streak", value: "5 days" },
		]);
		expect(frameOf(o.widgets[0]!).caption).toBe("Nov 23 – Dec 20");
		expect(grounded(o)).toEqual([]);
	});

	test("days: today with none yet is today, not missed, nor counted; Saturday keeps Friday's streak", async () => {
		const call = REGISTRY.call("code", DAYS, "2026-12-19")!;
		const o = await REGISTRY.run(call, { load: testLoader({ today: "2026-12-19" }), today: "2026-12-19" });
		const d = partOf(o.widgets[0]!, "grid");
		expect(d.rows).toHaveLength(4);
		expect(d.rows[3]!.cells.map((c) => c.state)).toEqual(["on", "on", "on", "on", "on", "today", "future"]);
		expect(o.text).toBe("I've contributed on GitHub on 20 of the last 26 days, 5 days in a row through Dec 18.");
	});

	test("trend: contributions a week over the last year, back from the last whole day, the busiest week", async () => {
		const o = await view(TREND);
		expect(o.calls).toEqual([{ source: "github", tool: "days", input: { days: 365 } }]);
		expect(types(o.widgets)).toEqual(["figure+chart"]);
		expect(valid(o.widgets)).toBe(true);
		const d = partOf(o.widgets[0]!, "chart");
		const f = partOf(o.widgets[0]!, "figure");
		expect(frameOf(o.widgets[0]!).title).toBe("GitHub · last year");
		expect(d.series[0]!.points).toHaveLength(52);
		// Seven days each, through yesterday, Thursday: every week the stand-in's 15.
		expect(d.series[0]!.points.at(-1)).toEqual({ x: "2026-12-11", y: 15 });
		expect(d.series[0]!.points[0]).toEqual({ x: "2025-12-19", y: 15 });
		expect(f).toMatchObject({ display: "780", unit: "contributions" });
		// A tie: the latest.
		expect(f.stats).toEqual([{ label: "busiest week", value: "Dec 11 (15)" }]);
		expect(frameOf(o.widgets[0]!).caption).toBe("Dec 19, 2025 – Dec 17, 2026");
		expect(o.text).toBe("I've made 780 GitHub contributions in the last year, the most in the week of Dec 11 (15).");
		expect(grounded(o)).toEqual([]);
		const month = await view({ ...TREND, period: "last_30_days" });
		expect(frameOf(month.widgets[0]!)).toMatchObject({ title: "GitHub · last 4 weeks", parts: [{}, { series: [{ points: { length: 4 } }] }] });
	});

	test("projects: public repositories by days with a commit over 2 weeks, linked, each one's last day", async () => {
		const o = await view(PROJECTS);
		expect(o.calls).toEqual([{ source: "github", tool: "projects", input: { days: 14, limit: 5 } }]);
		expect(types(o.widgets)).toEqual(["rows"]);
		expect(valid(o.widgets)).toBe(true);
		// A tie on days: the latest first.
		expect(data<unknown>(o)).toEqual({
			name: "github",
			title: "GitHub · projects, last 2 weeks",
			parts: [
				{
					type: "rows",
					source: "code",
					rows: [
						{ title: "sub-human", value: "4 days", bar: 1, href: "https://github.com/tatimblin/sub-human" },
						{ title: "tristantimblin.dev", value: "4 days", bar: 1, href: "https://github.com/tatimblin/tristantimblin.dev" },
						{ title: "dotgrid", value: "2 days", bar: 0.5, href: "https://github.com/tatimblin/dotgrid" },
					],
				},
			],
			caption: "Dec 5 – Dec 18",
		});
		expect(o.text).toBe("In the last 2 weeks, I've committed to sub-human on 4 days, the most of any public project.");
		expect(JSON.parse(o.content).data.note).toContain("private ones are never named");
		expect(grounded(o)).toEqual([]);
		const week = await view({ ...PROJECTS, period: "last_7_days" });
		expect(frameOf(week.widgets[0]!).title).toBe("GitHub · projects, last week");
		expect(rowsOf(week.widgets[0]!)).toMatchObject([{ title: "sub-human", value: "2 days" }, { title: "tristantimblin.dev" }, { title: "dotgrid", value: "1 day" }]);
	});

	test("languages: public commits a calendar month, the last 12, a language stacked on another", async () => {
		const o = await view(LANGUAGES);
		expect(o.calls).toEqual([{ source: "github", tool: "languages", input: { days: 366 } }]);
		expect(types(o.widgets)).toEqual(["chart"]);
		expect(valid(o.widgets)).toBe(true);
		const frame = frameOf(o.widgets[0]!);
		expect(frame).toMatchObject({ name: "github", title: "GitHub · languages, last 12 months", caption: "by commits, public repos" });
		const chart = frame.parts[0] as { stack?: boolean; series: { label: string; sub: string; points: { x: string; y: number }[] }[] };
		expect(chart.stack).toBe(true);
		expect(chart.series.map((s) => s.label)).toEqual(["TypeScript", "Shell", "JavaScript"]);
		for (const s of chart.series) expect([s.points.length, s.points[0]!.x, s.points.at(-1)!.x]).toEqual([12, "2026-01-01", "2026-12-01"]);
		// The bars add up to the total the shares are of.
		const { data: d } = JSON.parse(o.content);
		expect(chart.series.flatMap((s) => s.points).reduce((n, p) => n + p.y, 0)).toBe(d.commits);
		const [ts, sh, js] = chart.series.map((s) => s.sub);
		expect(o.text).toBe(`${ts} of my public commits in the last 12 months were TypeScript, then Shell (${sh}) and JavaScript (${js}).`);
		expect(grounded(o)).toEqual([]);
	});

	test("languages: past the third, one more is named and several are other; a sliver is <1%", async () => {
		const answer = (langs: [string, number][]) => ({
			from: "2025-12-18",
			through: "2026-12-18",
			commits: 1,
			languages: [],
			// December 2025 is before the 12 months: not counted.
			months: [{ month: "2025-12", languages: [{ language: "COBOL", commits: 999 }] }, { month: "2026-12", languages: langs.map(([language, commits]) => ({ language, commits })) }],
		});
		const series = async (langs: [string, number][]) => {
			const o = await withLanguages(answer(langs));
			expect(grounded(o)).toEqual([]);
			return (frameOf(o.widgets[0]!).parts[0] as { series: { label: string; sub: string }[] }).series.map((s) => `${s.label} ${s.sub}`);
		};
		expect(await series([["TypeScript", 700], ["Rust", 298], ["Go", 1], ["Shell", 1]])).toEqual(["TypeScript 70%", "Rust 30%", "Go <1%", "Shell <1%"]);
		expect(await series([["TypeScript", 60], ["Rust", 20], ["Go", 10], ["Shell", 6], ["CSS", 4]])).toEqual(["TypeScript 60%", "Rust 20%", "Go 10%", "other 10%"]);
	});

	test("languages over a shorter span, or from a Data Worker with no months: the top one's share, then the next two", async () => {
		const month = await view({ ...LANGUAGES, period: "last_30_days" });
		expect(types(month.widgets)).toEqual(["figure"]);
		expect(grounded(month)).toEqual([]);
		const old = await withLanguages({ from: "2025-12-18", through: "2026-12-18", commits: 100, languages: [{ language: "TypeScript", commits: 60 }, { language: "Shell", commits: 33 }, { language: "JavaScript", commits: 7 }] });
		expect(types(old.widgets)).toEqual(["figure"]);
		expect(valid(old.widgets)).toBe(true);
		expect(old.text).toBe("60% of my public commits in the last year were TypeScript, then Shell (33%) and JavaScript (7%).");
		expect(grounded(old)).toEqual([]);
	});

	test("releases: each project's latest, newest first, dated, linked to its release, its version dim", async () => {
		const o = await view(RELEASES);
		expect(o.calls).toEqual([{ source: "github", tool: "releases", input: { limit: 20 } }]);
		expect(types(o.widgets)).toEqual(["rows"]);
		expect(valid(o.widgets)).toBe(true);
		expect(frameOf(o.widgets[0]!)).toMatchObject({ name: "github", title: "GitHub · releases", caption: "latest from each project" });
		expect(rowsOf(o.widgets[0]!)).toEqual([
			{ title: "dotgrid", detail: "v0.1.6", value: "Dec 15", href: "https://github.com/tatimblin/dotgrid/releases/tag/v0.1.6" },
			{ title: "sub-human", detail: "v0.8.0", value: "Dec 9", href: "https://github.com/tatimblin/sub-human/releases/tag/v0.8.0" },
			// A crate's tag, shown without its crate.
			{ title: "sonos-sdk", detail: "v0.15.2", value: "Nov 28", href: "https://github.com/tatimblin/sonos-sdk/releases/tag/sonos-sdk-v0.15.2" },
		]);
		expect(o.text).toBe("My latest release is dotgrid v0.1.6, on Dec 15.");
		const model = JSON.parse(o.content).data;
		// The model still reads the older ones.
		expect(model.releases).toHaveLength(4);
		expect(model.releases[2]).toMatchObject({ repo: "sonos-sdk", version: "v0.15.2", tag: "sonos-sdk-v0.15.2", language: "Rust" });
		expect(model.note).toContain("Private repositories never appear");
		expect(grounded(o)).toEqual([]);
	});

	test("releases over a window: those in it, and how many", async () => {
		const o = await view({ ...RELEASES, period: "last_7_days" });
		expect(o.calls).toEqual([{ source: "github", tool: "releases", input: { days: 7, limit: 20 } }]);
		expect(frameOf(o.widgets[0]!)).toMatchObject({ title: "GitHub · releases, last week", parts: [{ rows: [{ title: "dotgrid", value: "Dec 15" }] }], caption: "Dec 12 – Dec 18" });
		expect(o.text).toBe("I've published 1 release in the last week, the latest dotgrid v0.1.6 on Dec 15.");
		expect(grounded(o)).toEqual([]);
	});

	test("releases over a window with more than the list: the count is every one in it, the card the latest 20", async () => {
		const one = (i: number) => ({ date: "2026-12-01", repo: `tatimblin/r${i}`, name: `r${i}`, tag: "v1.0.0", version: "v1.0.0", title: null, url: `https://github.com/tatimblin/r${i}/releases/tag/v1.0.0`, language: null, publishedAt: "2026-12-01T20:00:00.000Z" });
		const rpc = { call: async () => ({ from: "2025-12-20", through: "2026-12-01", total: 37, releases: Array.from({ length: 20 }, (_, i) => one(i)) }) };
		const o = await REGISTRY.run(REGISTRY.call("code", { ...RELEASES, period: "this_year" }, FRIDAY)!, { load: memoryLoader(() => "", { rpc }), today: FRIDAY });
		expect(o.text).toBe("I've published 37 releases in the last year, the latest r0 v1.0.0 on Dec 1.");
		expect(frameOf(o.widgets[0]!).caption).toBe("Dec 20, 2025 – Dec 18, 2026 · latest 20 of 37");
		expect(rowsOf(o.widgets[0]!)).toHaveLength(20);
		expect(JSON.parse(o.content).data).toMatchObject({ total: 37, listed: 20 });
		expect(grounded(o)).toEqual([]);
	});

	test("releases: a project that ships often takes one row, and the card stops at five; a window lists every one", async () => {
		const one = (name: string, date: string) => ({ date, repo: `tatimblin/${name}`, name, tag: "v1.0.0", version: "v1.0.0", title: null, url: `https://github.com/tatimblin/${name}/releases/tag/v1.0.0`, language: null, publishedAt: `${date}T20:00:00.000Z` });
		const list = [one("a", "2026-12-17"), one("a", "2026-12-16"), one("b", "2026-12-15"), one("a", "2026-12-14"), ...["c", "d", "e", "f"].map((n) => one(n, "2026-12-13"))];
		const load = (from: string | null) => memoryLoader(() => "", { rpc: { call: async () => ({ from, through: "2026-12-17", total: list.length, releases: list }) } });
		const latest = await REGISTRY.run(REGISTRY.call("code", RELEASES, FRIDAY)!, { load: load(null), today: FRIDAY });
		expect(rowsOf(latest.widgets[0]!).map((r) => [r.title, r.value])).toEqual([["a", "Dec 17"], ["b", "Dec 15"], ["c", "Dec 13"], ["d", "Dec 13"], ["e", "Dec 13"]]);
		const week = await REGISTRY.run(REGISTRY.call("code", { ...RELEASES, period: "last_7_days" }, FRIDAY)!, { load: load("2026-12-12"), today: FRIDAY });
		expect(rowsOf(week.widgets[0]!)).toHaveLength(list.length);
	});

	test("releases with none: no card, and why", async () => {
		const empty = await view(RELEASES, ["github.releases"]);
		expect(empty.widgets).toEqual([]);
		expect(empty.text).toBe("My GitHub release log is empty right now.");
		expect(JSON.parse(empty.content).data).toMatchObject({ view: "releases", card: null, note: expect.stringContaining("No card") });
		const quiet = await view({ ...RELEASES, period: "last_7_days" }, ["github.releases"]);
		expect(quiet.text).toBe("I haven't published a release in the last week.");
		expect(quiet.widgets).toEqual([]);
	});

	test("an empty log: no card, a plain sentence, for every view", async () => {
		const empty = ["github.days", "github.streaks", "github.projects", "github.languages"];
		for (const v of ["days", "trend", "projects", "languages"] as const) {
			const o = await view(VIEWS[v], empty);
			expect(o.ok).toBe(true);
			expect(o.widgets).toEqual([]);
			expect(o.text).toBe("My GitHub log is empty right now.");
			expect(JSON.parse(o.content).data).toMatchObject({ view: v, card: null, note: expect.stringContaining("No card") });
		}
	});

	test("no Data Worker: it can't reach it, no card, for every view", async () => {
		for (const v of ["days", "trend", "projects", "languages", "releases"] as const) {
			const o = await REGISTRY.run(REGISTRY.call("code", VIEWS[v], FRIDAY)!, { load: memoryLoader(() => ""), today: FRIDAY });
			expect(o.ok).toBe(false);
			expect(o.text).toBe("I can't reach my GitHub log right now.");
			expect(o.widgets).toEqual([]);
		}
	});

	test("follow-ups stay on code, never the question just asked", () => {
		const cap = REGISTRY.get("code")!;
		const asked = (input: Record<string, unknown>) => cap.followups!(REGISTRY.call("code", input, FRIDAY)!.input as never, null, FRIDAY).map((q) => q.label);
		expect(asked(PROJECTS)).not.toContain("what have you been coding on lately?");
		expect(asked(PROJECTS)).toContain("what languages do you code in most?");
		expect(asked(PROJECTS)).toContain("what have you shipped lately?");
		expect(asked(RELEASES)).not.toContain("any new releases?");
		expect(asked({ verb: "stats", metric: "contributions", by: "total", period: "this_week" })).not.toContain("how many GitHub contributions this week?");
		expect(asked({ verb: "stats", metric: "contributions", by: "total", period: "this_week" })).toContain("how many GitHub contributions in the last 30 days?");
	});
});

test("today is San Francisco's date, not UTC's", () => {
	// 5pm Sunday in San Francisco is already Monday in UTC.
	expect(localDate(new Date("2026-12-14T01:00:00Z"))).toBe("2026-12-13");
	expect(localDate(new Date("2026-12-14T09:00:00Z"))).toBe("2026-12-14");
});

