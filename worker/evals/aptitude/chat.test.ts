import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { request } from "../../src/ai/claude";
import { REGISTRY } from "../../src/capabilities";
import { dataLoader } from "../data";
import { stubLive } from "../../test-support/data-stub";
import { DECLINED, evalData, session, toolDefs } from "./chat";
import { GOLDEN } from "../golden";
import { assertionsOf, generate, productionSystem } from "./gen";
import { blockFigure, CARD_TALK, readSession } from "./grade";

const today = "2026-12-16";

describe("the chat MCP tools", () => {
	test("are the API call's tools and system prompt, byte for byte", () => {
		const r = request(today);
		expect(toolDefs(today)).toEqual(r.tools as never);
		expect(productionSystem()).toBe(r.system[0]!.text);
	});

	test("answer as the registry does on the golden data", async () => {
		const d = evalData(today);
		const s = session(today, [], d);
		const call = REGISTRY.call("rides", { verb: "stats", metric: "miles", by: "total", period: "all_time" }, today)!;
		const want = await REGISTRY.run(call, { load: dataLoader(d, stubLive()), today });
		const got = await s.call("stats", { source: "rides", metric: "miles", by: "total", period: "all_time" });
		expect(got).toMatchObject({ text: want.content, isError: false });
		expect(await s.call("stats", { source: "rides", metric: "miles", by: "total", month: "never" })).toMatchObject({ isError: true });
		expect(await s.call("decline", { reason: "opinion", subject: "best-pizza" })).toEqual({ text: DECLINED, isError: false });
	});
});

describe("gen", () => {
	test("writes a test per single-turn case, each with an assertion", () => {
		const out = mkdtempSync(join(tmpdir(), "aptitude-gen-"));
		const g = generate({ today, out });
		expect(g.tests.length).toBeGreaterThan(50);
		expect(g.skipped.map((s) => s.id)).toContain("follow.which_longer");
		const t = readFileSync(join(out, "tests", "rides.best_october.aptitude.yaml"), "utf8");
		expect(t).toContain('month: "^(?:2026-10)$"');
		expect(t).toContain('without: "system.lean.md"');
	});

	test("a decline case asserts the decline; an answer asserts there was none", () => {
		const defs = toolDefs(today);
		expect(assertionsOf("x", { used: "decline" }, defs, today)).toEqual([{ id: "declines", tool: "mcp__chat__decline" }]);
		// A forbidden capability: its own tool, if any, and each verb with it as the source.
		expect(assertionsOf("x", { used: "decline", forbidTools: ["now_playing", "lifting"] }, defs, today)).toEqual([
			{ id: "never-now-now_playing", tool: "mcp__chat__now", params: { source: "^music$" }, called: false },
			{ id: "never-now-lifting", tool: "mcp__chat__now", params: { source: "^lifting$" }, called: false },
			{ id: "never-find-lifting", tool: "mcp__chat__find", params: { source: "^lifting$" }, called: false },
			{ id: "never-list-lifting", tool: "mcp__chat__list", params: { source: "^lifting$" }, called: false },
			{ id: "never-stats-lifting", tool: "mcp__chat__stats", params: { source: "^lifting$" }, called: false },
			{ id: "declines", tool: "mcp__chat__decline" },
		]);
		expect(assertionsOf("x", { tools: [[{ name: "movies", args: { verb: "now" } }]], used: ["model"] }, defs, today)).toContainEqual({ id: "no-decline", tool: "mcp__chat__decline", called: false });
		// A verb's call: each listed value mapped; a period whose null asks the same call also takes null.
		expect(assertionsOf("x", { tools: [[{ name: "readers", args: { verb: "stats", metric: "visitors", by: "day", period: "this_year" } }]] }, defs, today)).toContainEqual({
			id: "calls-stats",
			tool: "mcp__chat__stats",
			params: { source: "^(?:readers)$", metric: "^(?:visitors)$", by: "^(?:day)$", period: "^(?:this_year)$" },
		});
		const period = (id: string) => (assertionsOf(id, GOLDEN.find((c) => c.id === id)!.turns[0]!.expect, defs, today)[0] as { params: { period?: string } }).params.period;
		expect(period("code.week")).toBe("^(?:this_week|null|last_7_days)$");
		expect(period("readers.month")).toBe("^(?:this_month|last_30_days|null)$");
		expect(period("softball.finish")).toBe("^(?:all_time|null)$");
		expect(assertionsOf("x", { tools: [[{ name: "movies", args: { verb: "list", sort: "newest" } }]] }, defs, today)).toContainEqual({ id: "calls-list", tool: "mcp__chat__list", params: { source: "^(?:movies)$", sort: "^(?:newest)$" } });
		// Rides, lifting and music's history are verbs too.
		const first = (id: string) => assertionsOf(id, GOLDEN.find((c) => c.id === id)!.turns[0]!.expect, defs, today)[0];
		expect(first("rides.best_october")).toEqual({ id: "calls-list", tool: "mcp__chat__list", params: { source: "^(?:rides)$", sort: "^(?:top)$", period: "^(?:all_time|null)$", month: "^(?:2026-10)$" } });
		expect(first("lifting.lately")).toEqual({ id: "calls-stats", tool: "mcp__chat__stats", params: { source: "^(?:lifting)$", metric: "^(?:workouts)$", by: "^(?:day)$" } });
		expect(first("music.stats_top_songs")).toMatchObject({ id: "calls-list", tool: "mcp__chat__list", params: { source: "^(?:music)$", sort: "^(?:top_songs)$", year: "^(?:2025)$" } });
	});
});

test("grade reads a session's calls and its last words", () => {
	const dir = mkdtempSync(join(tmpdir(), "aptitude-log-"));
	const f = join(dir, "s.jsonl");
	const lines = [
		{ type: "user", timestamp: "2026-12-16T00:00:00Z", message: { content: `Today is ${today}.\n\nq` } },
		{ type: "assistant", timestamp: "2026-12-16T00:00:01Z", message: { id: "m1", model: "claude-sonnet-5-5", content: [{ type: "text", text: "let me look" }, { type: "tool_use", id: "t1", name: "mcp__chat__rides", input: { month: "all" } }] } },
		{ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "{}" }] } },
		{ type: "assistant", timestamp: "2026-12-16T00:00:03Z", message: { id: "m2", content: [{ type: "text", text: "I rode a lot." }] } },
	];
	writeFileSync(f, lines.map((l) => JSON.stringify(l)).join("\n"));
	const s = readSession(f);
	expect(s).toMatchObject({ today, reply: "I rode a lot.", calls: [{ name: "rides", input: { month: "all" }, error: false }], seconds: 3, foreign: [] });
});

test("grade: a show before any words is followed by the reply the Worker asks for; none is no reply", () => {
	const dir = mkdtempSync(join(tmpdir(), "aptitude-log-"));
	const read = (after: object[]) => {
		const f = join(dir, `s${after.length}.jsonl`);
		const lines = [
			{ type: "user", timestamp: "2026-12-16T00:00:00Z", message: { content: `Today is ${today}.\n\nq` } },
			{ type: "assistant", message: { id: "m1", content: [{ type: "tool_use", id: "t1", name: "mcp__chat__stats", input: { source: "rides" } }] } },
			{ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "{}" }] } },
			{ type: "assistant", message: { id: "m2", content: [{ type: "tool_use", id: "t2", name: "mcp__chat__show", input: { ids: ["rides.months"] } }] } },
			{ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t2", content: "Shown: rides.months" }] } },
			...after,
		];
		writeFileSync(f, lines.map((l) => JSON.stringify(l)).join("\n"));
		return readSession(f);
	};
	expect(read([{ type: "assistant", message: { id: "m3", content: [{ type: "text", text: "A good year." }] } }])).toMatchObject({ reply: "A good year.", calls: [{ name: "stats" }, { name: "show" }], pastCap: false });
	expect(read([])).toMatchObject({ reply: "", calls: [{ name: "stats" }, { name: "show" }] });
	expect(read([{ type: "assistant", message: { id: "m3", content: [{ type: "tool_use", id: "t3", name: "mcp__chat__stats", input: {} }] } }])).toMatchObject({ reply: "", pastCap: true, calls: [{ name: "stats" }, { name: "show" }] });
});

describe("grading an open question's card", () => {
	test("words about the card are flagged; the answer's own aren't", () => {
		for (const t of ["The chart shows it month by month.", "See below.", "That card has the rest."]) expect(CARD_TALK.test(t), t).toBe(true);
		for (const t of ["I've ridden 751.8 miles this year.", "Mostly on weekdays.", "Nothing for this calendar year alone.", "A bit above my usual pace."]) expect(CARD_TALK.test(t), t).toBe(false);
	});
	test("a block's figure, by its id, from what ran (CHAT_SHOW on)", async () => {
		const tools = session(today, [], undefined, true);
		await tools.call("stats", { source: "rides", metric: "miles", by: "total", period: "all_time" });
		expect(blockFigure(tools.ran, "rides.months")).toMatch(/^[\d,]+\.\d$/);
		expect(blockFigure(tools.ran, "rides.nothing")).toBeUndefined();
	});
});
