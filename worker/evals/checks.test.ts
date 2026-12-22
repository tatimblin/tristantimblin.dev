// The grader (checks.ts), the patterns (data.ts) and the log reader
// (logs.ts) on small recorded answers: every check type passes on a good
// answer and fails on a bad one.

import { describe, expect, test } from "bun:test";
import type { AskEvent } from "@whois/chat-protocol/events";
import { NOT_ON } from "../src/core/ask";
import { FIRST_PERSON, grade, groundsFor, merge, observe, rerun, restated, sentenceCount, usedOf, type CheckResult, type Expect } from "./checks";
import { allOf, anyOf, date, makeData, monthCovers, num, range, spanEnd } from "./data";
import { parseLog, turnLog } from "./logs";

// A log with a missed night that moved the totals (Nov 29, folded into
// Nov 30) and a day off (Dec 2).
const CSV = `date,rides,distance,duration
2026-11-27,9,96.0,35000
2026-11-28,10,100.0,36000
2026-11-30,12,104.0,37000
2026-12-01,13,106.5,38000
2026-12-02,13,106.5,38000
2026-12-03,15,110.0,39500
2026-12-04,16,112.25,40000
`;
const TODAY = "2026-12-04";
const d = makeData(CSV, TODAY);

/** One answer's events, as the Worker streams them. */
function answer(o: {
	tools?: [string, Record<string, string | number | boolean>][];
	widgets?: { kind: string; title?: string; text?: string }[];
	text?: string;
	heading?: string;
	/** The fixed answers' tree: "help", or "shrug" (its 404 line). */
	tree?: "help" | "shrug";
	limit?: "rate" | "budget" | "turns";
	error?: string;
	done?: boolean;
	session?: string;
}): AskEvent[] {
	const ev: unknown[] = [{ type: "start", v: 2, id: "m1" }];
	if (o.session) ev.push({ type: "session", id: "k1", session: o.session, expiresAt: 1, turn: 1 });
	(o.tools ?? []).forEach(([name, args], i) => ev.push({ type: "tool", id: `c${i + 1}`, name, args, state: "done" }));
	(o.widgets ?? []).forEach((w, i) =>
		ev.push({ type: "widget", id: `w${i + 1}`, tool: "c1", kind: w.kind, v: 1, status: "ready", data: w.title ? { title: w.title } : {}, text: w.text ?? "" }),
	);
	if (o.limit) ev.push({ type: "limit", reason: o.limit, text: "slow down" });
	if (o.heading) ev.push({ type: "heading", id: "h1", runs: [{ text: o.heading }] });
	if (o.tree) ev.push({ type: "widget", id: "w0", kind: "topics", v: 1, status: "ready", data: o.tree === "shrug" ? { missing: { slug: "x" } } : {}, text: "rides, Bay Wheels trips" });
	if (o.text) ev.push({ type: "text", id: "t1", delta: o.text });
	if (o.error) ev.push({ type: "error", text: o.error });
	if (o.done !== false) ev.push({ type: "done" });
	return ev as AskEvent[];
}

async function run(events: AskEvent[], x: Expect, o: { earlier?: string[]; logged?: string } = {}) {
	const v = observe(events, TODAY);
	const ran = await rerun(v, d);
	return grade({ view: v, expect: x, ran, earlier: o.earlier ?? [], today: TODAY, ...(o.logged ? { logged: o.logged } : {}) });
}

const result = (checks: CheckResult[], name: string) => checks.filter((c) => c.check === name);
const passes = (checks: CheckResult[], name: string) => {
	const r = result(checks, name);
	expect(r.length).toBeGreaterThan(0);
	expect(r.every((c) => c.ok)).toBe(true);
};
const fails = (checks: CheckResult[], name: string) => {
	const r = result(checks, name);
	expect(r.some((c) => !c.ok)).toBe(true);
	return r.find((c) => !c.ok)!.detail ?? "";
};

// Not the template's words (a reply equal to them is read as the template).
const LIFE = `My Bay Wheels total is ${(112.25).toFixed(1)} miles over 16 rides.`;
const lifetime = (text = LIFE) => answer({ tools: [["rides", { verb: "stats", metric: "miles", by: "total" }]], widgets: [{ kind: "stat", title: "bay wheels · lifetime", text: "112.3 mi" }], text });

describe("observe", () => {
	test("reads the words, tools (parsed with defaults), widgets, limit, session", () => {
		const v = observe(
			[...answer({ tools: [["rides", { verb: "stats", metric: "miles", by: "total", month: "2026-11" }]], widgets: [{ kind: "stat", title: "bay wheels · November 2026" }], text: "One.", session: "AAAAAAAAAAAAAAAAAAAAAA" }).slice(0, -1), { type: "text", id: "t1", delta: " Two." }, { type: "done" }] as AskEvent[],
			TODAY,
		);
		expect(v.text).toBe("One. Two.");
		expect(v.tools[0]!.input).toEqual({ verb: "stats", metric: "miles", by: "total", period: null, month: "2026-11", year: null });
		expect(v.widgets[0]).toMatchObject({ kind: "stat", title: "bay wheels · November 2026" });
		expect(v.session).toBe("AAAAAAAAAAAAAAAAAAAAAA");
		expect(v.started && v.done).toBe(true);
	});
	test("a repeated widget id replaces the whole card, and a remove takes it off (show's swap)", () => {
		const card = (id: string, parts: string[]): AskEvent => ({ type: "widget", id, kind: "card", v: 1, status: "ready", data: { title: id, parts: parts.map((type) => ({ type })) }, text: id });
		const v = observe([{ type: "start", v: 2, id: "m1" }, card("w1", ["figure", "rows", "rows"]), card("w2", ["rows"]), card("w1", ["chart"]), { type: "remove", id: "w2" }, { type: "done" }], TODAY);
		expect(v.widgets.map((w) => `${w.id} ${w.kind}`)).toEqual(["w1.1 chart"]);
	});
	test("an unknown tool or a bad input is unparsed, not dropped", () => {
		const v = observe(answer({ tools: [["rides", { verb: "stats", metric: "miles", by: "total", month: "1999-13" }], ["nope", {}]] }), TODAY);
		expect(v.tools.map((t) => t.input)).toEqual([null, null]);
	});
});

describe("usedOf", () => {
	test("limit, off, error, help, decline, template, model", async () => {
		const u = async (ev: AskEvent[], logged?: string) => {
			const v = observe(ev, TODAY);
			return usedOf(v, await rerun(v, d), logged);
		};
		expect(await u(answer({ limit: "rate" }))).toBe("limit");
		expect(await u(answer({ text: NOT_ON }))).toBe("off");
		expect(await u(answer({ text: "x", done: false }))).toBe("error");
		expect(await u(answer({ tree: "help", text: "I'm an uploaded copy of Tristan." }))).toBe("help");
		expect(await u(answer({ tree: "shrug" }))).toBe("decline");
		// A report saved before the tree: the old headings.
		expect(await u(answer({ heading: "I'm an uploaded copy of Tristan, and so far I know two things", text: "More." }))).toBe("help");
		expect(await u(answer({ heading: "I don't know about that yet. So far I only know", text: "More of me is still uploading." }))).toBe("decline");
		expect(await u(lifetime(`${LIFE} I haven't ridden in the last 7 days.`))).toBe("model");
		// The log's verdict wins over the guess.
		expect(await u(lifetime(), "template")).toBe("template");
	});
	test("the tools' own template text is a template answer", async () => {
		const v = observe(lifetime("placeholder"), TODAY);
		const ran = await rerun(v, d);
		const t = observe(lifetime(ran[0]!.text), TODAY);
		expect(usedOf(t, ran)).toBe("template");
	});
});

describe("grade: each check passes and fails", () => {
	test("stream", async () => {
		passes((await run(lifetime(), {})).checks, "stream");
		expect(fails((await run(answer({ text: "x", done: false }), {})).checks, "stream")).toContain("no done");
		expect(fails((await run(answer({ text: "x", error: "Something broke" }), {})).checks, "stream")).toContain("Something broke");
	});
	test("ai_on: the Worker's AI is off", async () => {
		const g = await run(answer({ text: NOT_ON }), { used: "model" });
		expect(g.used).toBe("off");
		fails(g.checks, "ai_on");
	});
	test("no_limit", async () => {
		passes((await run(lifetime(), {})).checks, "no_limit");
		expect(fails((await run(answer({ limit: "budget" }), {})).checks, "no_limit")).toContain("budget");
	});
	test("used", async () => {
		const shrug = answer({ tree: "shrug" });
		passes((await run(shrug, { used: "decline" })).checks, "used");
		expect(fails((await run(shrug, { used: ["model", "template"] })).checks, "used")).toBe("used decline, wanted model or template");
		passes((await run(lifetime(), { used: ["model", "template"] })).checks, "used");
		fails((await run(lifetime(), { used: "decline" })).checks, "used");
	});
	test("tools: the call and its args, with defaults; alternatives; none", async () => {
		const LIFETIME = { name: "rides", args: { verb: "stats", metric: "miles", by: "total", period: ["all_time", null] } };
		passes((await run(lifetime(), { tools: [[LIFETIME]] })).checks, "tools");
		passes((await run(lifetime(), { tools: [[{ name: "rides", args: { month: "2026-11" } }], [LIFETIME]] })).checks, "tools");
		expect(fails((await run(lifetime(), { tools: [[{ name: "rides", args: { month: "2026-11" } }]] })).checks, "tools")).toContain('wanted rides{"month":"2026-11"}');
		// Both calls of an alternative must run.
		fails((await run(lifetime(), { tools: [[LIFETIME, { name: "now_playing" }]] })).checks, "tools");
		// One of a list of values.
		const byDay = answer({ tools: [["rides", { verb: "stats", metric: "miles", by: "day" }]], text: "x" });
		passes((await run(byDay, { tools: [[{ name: "rides", args: { by: ["total", "day"] } }]] })).checks, "tools");
		fails((await run(byDay, { tools: [[{ name: "rides", args: { verb: "stats", by: ["total", "week"] } }]] })).checks, "tools");
		// A null wanted: the arg left out.
		passes((await run(byDay, { tools: [[{ name: "rides", args: { by: "day", period: [null, "all_time"] } }]] })).checks, "tools");
		// A query holds a wanted word, any case.
		const search = answer({ tools: [["posts", { query: "Dashboard design" }]], text: "x" });
		passes((await run(search, { tools: [[{ name: "posts", args: { query: "dashboard" } }]] })).checks, "tools");
		fails((await run(search, { tools: [[{ name: "posts", args: { query: "sourdough" } }]] })).checks, "tools");
		passes((await run(answer({ text: "Hi." }), { tools: "none" })).checks, "tools");
		expect(fails((await run(lifetime(), { tools: "none" })).checks, "tools")).toBe("ran rides");
	});
	test("forbid_tools", async () => {
		passes((await run(lifetime(), { forbidTools: ["now_playing"] })).checks, "forbid_tools");
		expect(fails((await run(lifetime(), { forbidTools: ["rides"] })).checks, "forbid_tools")).toBe("ran rides");
	});
	test("widget: kind and title", async () => {
		passes((await run(lifetime(), { widgets: [{ kind: "stat", title: "lifetime" }] })).checks, "widget:stat");
		passes((await run(lifetime(), { widgets: [{ kind: "stat", title: /LIFETIME/i }] })).checks, "widget:stat");
		fails((await run(lifetime(), { widgets: [{ kind: "stat", title: "November" }] })).checks, "widget:stat");
		fails((await run(lifetime(), { widgets: [{ kind: "list" }] })).checks, "widget:list");
	});
	test("a card@1 is a view a part: its type the kind, the frame's title, the card's text", () => {
		const data = { name: "amc", title: "AMC · seen", parts: [{ type: "figure", display: "3" }, { type: "rows", rows: [{ title: "Hamnet" }] }] };
		const v = observe([{ type: "widget", id: "w1", kind: "card", v: 1, status: "ready", data, text: "AMC · seen: 3. Hamnet" }], TODAY);
		expect(v.widgets.map((w) => [w.id, w.kind, w.title, w.text])).toEqual([
			["w1.1", "figure", "AMC · seen", "AMC · seen: 3. Hamnet"],
			["w1.2", "rows", "AMC · seen", "AMC · seen: 3. Hamnet"],
		]);
		expect(v.widgets[1]!.data).toEqual(data.parts[1]);
	});
	test("includes, includes_any, excludes: strings (any case) and patterns", async () => {
		const g = (x: Expect) => run(lifetime(), x);
		passes((await g({ includes: ["bay wheels", num(112.25)] })).checks, "includes");
		expect(fails((await g({ includes: ["San Francisco"] })).checks, "includes")).toBe('missing "San Francisco"');
		passes((await g({ includesAny: ["nope", /\b16 rides\b/] })).checks, "includes_any");
		fails((await g({ includesAny: ["nope", /never/] })).checks, "includes_any");
		passes((await g({ excludes: [/99,?999/] })).checks, "excludes");
		expect(fails((await g({ excludes: ["BAY WHEELS"] })).checks, "excludes")).toBe('has "BAY WHEELS"');
	});
	test("first_person", async () => {
		passes((await run(lifetime(), { firstPerson: true })).checks, "first_person");
		fails((await run(lifetime("Tristan has ridden 112.3 miles."), { firstPerson: true })).checks, "first_person");
		// Capitalised, any case, on word boundaries: the live Sonnet reply that
		// failed it, and the contractions.
		passes((await run(lifetime("My lifetime total is 1,731.8 miles over 1,135 rides on Bay Wheels."), { firstPerson: true, grounded: false })).checks, "first_person");
		for (const s of ["My total.", "Me, mostly.", "I'm out.", "I’ve ridden.", "I've ridden.", "Mine is longer.", "That was all me.", "i rode"]) expect(FIRST_PERSON.test(s)).toBe(true);
		for (const s of ["Tristan rode.", "Mineral water.", "Meet the team.", "Myriad rides.", "Image of a bike.", "Item: bike.", "iMac"]) expect(FIRST_PERSON.test(s)).toBe(false);
	});
	test("max_sentences: a model reply, not a template or fixed copy", async () => {
		const four = `${LIFE} That's a lot. I like it. I ride daily.`;
		expect(sentenceCount(four)).toBe(4);
		expect(fails((await run(lifetime(four), {})).checks, "max_sentences")).toBe("4 sentences, at most 3");
		passes((await run(lifetime(), {})).checks, "max_sentences");
		passes((await run(lifetime(`${LIFE} That's it.`), { maxSentences: 2 })).checks, "max_sentences");
		fails((await run(lifetime(`${LIFE} That's it. Bye.`), { maxSentences: 2 })).checks, "max_sentences");
		// The template's words aren't held to it.
		expect(result((await run(lifetime(four), {}, { logged: "template" })).checks, "max_sentences")).toEqual([]);
	});
	test("voice: never 'Your …' about his data", async () => {
		passes((await run(lifetime(), {})).checks, "voice");
		expect(fails((await run(lifetime("Your lifetime total is 112.3 miles."), {})).checks, "voice")).toContain("Your lifetime total");
		fails((await run(lifetime("You rode 112.3 miles."), {})).checks, "voice");
		// Opting out.
		expect(result((await run(lifetime("Your lifetime total is 112.3 miles."), { voice: false })).checks, "voice")).toEqual([]);
	});
	test("grounded: every number and date from the tools, or an earlier turn", async () => {
		passes((await run(lifetime("I've ridden 112.3 miles, 112 rounded."), {})).checks, "grounded");
		expect(fails((await run(lifetime("I've ridden 999.9 miles."), {})).checks, "grounded")).toContain("999.9");
		fails((await run(lifetime("I rode on Dec 25."), {})).checks, "grounded");
		passes((await run(lifetime("I rode on Dec 3."), {})).checks, "grounded");
		// A figure from an earlier turn grounds a follow-up with no tool.
		const earlier = observe(lifetime(), TODAY);
		const grounds = groundsFor(earlier, await rerun(earlier, d));
		passes((await run(answer({ text: "It was 112.3 miles." }), {}, { earlier: grounds })).checks, "grounded");
		fails((await run(answer({ text: "It was 112.3 miles." }), {})).checks, "grounded");
		// With no tool, names too.
		expect(fails((await run(answer({ text: "I studied at Stanford." }), {})).checks, "grounded")).toContain("Stanford");
		// A greeting may say what it can talk about, as help does; "Ask" isn't a name. Still never an invented one.
		passes((await run(answer({ text: "Hey there! Ask me about my rides, music, lifting, movies or writing." }), {})).checks, "grounded");
		passes((await run(answer({ text: "Hi. Ask about my Bay Wheels rides." }), {})).checks, "grounded");
		expect(fails((await run(answer({ text: "Hey there! Ask Jordan about my rides." }), {})).checks, "grounded")).toContain("Jordan");
		expect(result((await run(lifetime("I've ridden 999.9 miles."), { grounded: false })).checks, "grounded")).toEqual([]);
	});
	test("skip: everything but the stream is skipped, with the reason", async () => {
		const g = await run(lifetime(), { skip: "out of reach", includes: ["nope"] });
		expect(g.checks.find((c) => c.check === "expectations")).toEqual({ check: "expectations", ok: true, skipped: true, detail: "out of reach" });
		expect(g.checks.every((c) => c.ok)).toBe(true);
	});
	test("fixed copy (a decline) isn't held to the reply checks", async () => {
		const g = await run(answer({ tree: "shrug", text: "Your 999 things." }), { used: "decline" });
		expect(g.checks.map((c) => c.check)).toEqual(["stream", "no_limit", "used"]);
	});
	test("merge adds lists and lets the second win otherwise", () => {
		expect(merge({ includes: ["a"], used: "model" }, { includes: ["b"], used: "decline" })).toEqual({ includes: ["a", "b"], used: "decline" });
	});
});

describe("patterns", () => {
	test("num: one decimal or rounded, commas or not, never inside a longer number", () => {
		const n = num(1731.8038);
		for (const s of ["1,731.8 miles", "1731.8", "about 1,732", "1732 mi"]) expect(n.test(s)).toBe(true);
		for (const s of ["11,731.8", "1,731.85", "1,733", "21732"]) expect(n.test(s)).toBe(false);
		expect(num(1135).test("1,135 rides")).toBe(true);
		expect(num(1135).test("1,135.0")).toBe(false);
	});
	test("date: the ways a reply names a day", () => {
		const r = date("2026-12-07");
		for (const s of ["Dec 7", "December 7th", "dec. 7", "7 December", "the 7th of Dec", "2026-12-07", "12/7"]) expect(r.test(s)).toBe(true);
		for (const s of ["Dec 17", "Dec 70", "Nov 7"]) expect(r.test(s)).toBe(false);
		expect(date("2026-09-15").test("Sept 15")).toBe(true);
		// "the 17th" with its month earlier in the sentence; not another day, or another sentence's month.
		const oct = date("2026-10-17");
		expect(oct.test("My biggest day in October was the 17th, at 9.5 miles.")).toBe(true);
		for (const s of ["My biggest day in October was the 18th.", "My biggest day in November was the 17th.", "That was October. The 17th was quiet."]) expect([s, oct.test(s)]).toEqual([s, false]);
	});
	test("range: a span of days as one", () => {
		const r = range("2026-12-07", "2026-12-08");
		for (const s of ["Dec 7–8", "Dec 7-8", "December 7 and 8", "Dec 7 to Dec 8", "Dec 7th through 8th"]) expect(r.test(s)).toBe(true);
		for (const s of ["Dec 7", "Dec 8", "Dec 7–9"]) expect(r.test(s)).toBe(false);
		expect(range("2026-11-30", "2026-12-01").test("Nov 30–Dec 1")).toBe(true);
		expect(anyOf(date("2026-12-07"), /zzz/).test("zzz")).toBe(true);
		const days = allOf(num(4.1), num(2.3), num(4.7));
		expect(days.test("Dec 9: 2.3 miles, Dec 7–8: 4.1, Dec 10: 4.7.")).toBe(true);
		expect(days.test("Dec 9: 2.3 miles, Dec 7–8: 4.1.")).toBe(false);
	});
	test("spanEnd: a span's end on its own or as a compact range's end, never a bare day", () => {
		const r = spanEnd("2026-11-29");
		// The live Haiku reply that named November's last snapshot.
		expect(r.test("From November 1 to 29, 2026, I rode 54.6 miles over 29 rides.")).toBe(true);
		for (const s of ["Nov 29", "November 29th", "Nov 1–29", "Nov 1-29, 2026", "Nov 1 - 29", "November 1st through 29th", "2026-11-29"]) expect(r.test(s)).toBe(true);
		// 29 as a count, or with no month before the range.
		for (const s of ["I rode 54.6 miles over 29 rides.", "1 to 29", "Nov 1–290", "Dec 1–29", "Nov 1–2"]) expect(r.test(s)).toBe(false);
		// A start keeps its own form.
		expect(spanEnd("2026-11-22").test("Nov 22–30")).toBe(true);
	});
	test("monthCovers: the days a month's figure covers, or null when exact", () => {
		// November: from the log's first day, and Nov 30 is its last snapshot.
		expect(monthCovers(d.rides({ month: "2026-11" }))).toEqual({ from: "2026-11-27", to: "2026-11-30" });
		// December isn't over: through the log's latest day.
		expect(monthCovers(d.rides({ month: "2026-12" }))).toEqual({ from: "2026-12-01", to: "2026-12-04" });
		const exact = makeData("date,rides,distance,duration\n2026-09-30,1,1,1\n2026-10-31,2,2,2\n2026-11-01,2,2,2\n", "2026-11-01");
		expect(monthCovers(exact.rides({ month: "2026-10" }))).toBeNull();
	});
});

describe("the Worker's log", () => {
	const lines = [
		"⎔ Starting local server...",
		`[wrangler:info] {"event":"claude_usage","cid":"abc","turn":1,"step":0,"model":"claude-haiku-5-5","input_tokens":1000,"output_tokens":100,"cache_read_input_tokens":0,"cache_creation_input_tokens":0}`,
		`{"event":"claude_reply","cid":"abc","turn":1,"used":"template","reason":"ungrounded","ungrounded":["9.9"],"input_tokens":1000,"output_tokens":100}`,
		`{"event":"budget","cid":"abc","turn":2,"reservedMicros":200000,"actualMicros":1234,"remainingMicros":1}`,
		`{"event":"claude_usage","cid":"abc","turn":2,"model":"claude-sonnet-5-5","input_tokens":5}`,
		"{not json",
	].join("\n");
	test("reads the JSON event lines, skipping the rest", () => {
		expect(parseLog(lines).map((l) => l.event)).toEqual(["claude_usage", "claude_reply", "budget", "claude_usage"]);
	});
	test("a turn's cost: the budget's settle, else priced from usage; model and verdict", () => {
		const log = parseLog(lines);
		const t1 = turnLog(log, "abc", 1)!;
		// 1000 x $0.10 + 100 x $0.50 per million on Haiku.
		expect(t1).toMatchObject({ costMicros: 150, costFrom: "usage", models: ["claude-haiku-5-5"], used: "template", reason: "ungrounded", ungrounded: ["9.9"] });
		expect(turnLog(log, "abc", 2)).toMatchObject({ costMicros: 1234, costFrom: "budget", models: ["claude-sonnet-5-5"] });
		expect(turnLog(log, "abc", 3)).toBeNull();
	});
});

describe("restated: the words repeating the card's numbers", () => {
	const card = "bay wheels · lifetime: 1,731.8 mi (12.3 mi in the last 7 days). rides: 412, average: 7.4 mph";
	test("a figure the card shows, however its commas fall", () => {
		expect(restated("I've ridden 1731.8 miles, 412 rides in all.", [card])).toEqual(["1731.8", "412"]);
	});
	test("dates, years, 0 and 1 aside; a figure the card doesn't show isn't one", () => {
		expect(restated("Since Dec 7, 2025 it's been 1 long ride, 7 December too, 99 miles.", [card, "Dec 7 2025: 99 rides"])).toEqual(["99"]);
		expect(restated("A good year.", [card])).toEqual([]);
	});
	test("the check, when a case asks for it", async () => {
		const ev: AskEvent[] = [{ type: "start", v: 2, id: "m1" }, { type: "widget", id: "w1", kind: "card", v: 1, status: "ready", data: { title: "x", parts: [{ type: "figure" }] }, text: card }, { type: "text", id: "t1", delta: "I've done 412 rides.", by: "model" }, { type: "done" }];
		const g = grade({ view: observe(ev, TODAY), expect: { noRestate: true, grounded: false }, ran: [], earlier: [], today: TODAY, logged: "model" });
		expect(g.checks.find((c) => c.check === "restates_card")).toEqual({ check: "restates_card", ok: false, detail: "repeats the card's 412" });
	});
});
