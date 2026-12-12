import { describe, expect, test } from "bun:test";
import type Anthropic from "@anthropic-ai/sdk";
import { ask, NO_ANSWER } from "../core/ask";
import { checkEvent, type AskEvent } from "../core/events";
import { memoryLoader, type Load } from "../core/source";
import { REGISTRY } from "../capabilities";
import { claudeModel, MAX_ROUNDS, type ConverseOptions } from "./converse";
import { request } from "./claude";
import { fenced } from "./shared";
import type { Transcript, TranscriptTurn } from "../core/transcript";
import { fakeStream, text, use, type Step } from "./fake-stream";

const TODAY = "2026-12-12";
const CSV = `date,rides,distance,duration
2026-10-01,80,450.0,180000
2026-10-31,100,500.0,200000
2026-11-30,120,540.0,214400
2026-12-11,125,552.3,218000
`;
const src = (csv = CSV): Load => memoryLoader(() => csv, { live: { spotify: async () => null } });
const broken: Load = memoryLoader(() => {
	throw new Error("x");
}, { live: { spotify: async () => null } });

/** One typed question through the core with Claude on a fake stream: the
 *  events (each checked against the protocol), the log lines, and the fake. */
async function run(q: string, steps: Step[], o: { load?: Load; opts?: Omit<ConverseOptions, "stream" | "log"> } = {}) {
	const fake = fakeStream(...steps);
	const lines: string[] = [];
	const model = claudeModel(fake.stream, (l) => lines.push(l), o.opts);
	const ev: AskEvent[] = [];
	for await (const e of ask(q, o.load ?? src(), { today: TODAY, model })) ev.push(checkEvent(e));
	expect(ev[0]).toEqual({ type: "start", v: 2, id: "m1" });
	expect(ev.at(-1)).toEqual({ type: "done" });
	const logs = lines.map((l) => JSON.parse(l));
	// Nothing about the visitor's question is ever logged.
	expect(lines.join("\n")).not.toContain(q);
	return { ev, logs, fake, usage: logs.filter((l) => l.event === "claude_usage"), reply: logs.filter((l) => l.event === "claude_reply") };
}
const types = (ev: AskEvent[]) => ev.map((e) => (e.type === "tool" ? `tool:${e.state}` : e.type));
const words = (ev: AskEvent[]) => ev.flatMap((e) => (e.type === "text" ? [e.delta] : [])).join("");
const texts = (ev: AskEvent[]) => ev.filter((e): e is Extract<AskEvent, { type: "text" }> => e.type === "text");
/** The template sentence a rides call says on its own. */
const template = async (input: Record<string, unknown>, load = src()) =>
	(await REGISTRY.run(REGISTRY.call("rides", input, TODAY)!, { load, today: TODAY })).text;
const ALL = { month: "all", view: "total" };

describe("converse", () => {
	test("a reply with no tool streams a sentence at a time, then the suggestions", async () => {
		const reply = "I don't know about that yet. My uploads so far are rides and music.";
		const { ev, fake, reply: log } = await run("favorite food?", [{ content: [text(reply)], chunk: 4 }]);
		expect(types(ev)).toEqual(["start", "text", "text", "suggest", "done"]);
		expect(texts(ev).map((e) => [e.id, e.delta])).toEqual([
			["t1", "I don't know about that yet."],
			["t1", " My uploads so far are rides and music."],
		]);
		expect(fake.sent).toHaveLength(1);
		expect(log).toEqual([
			{ event: "claude_reply", used: "model", sentences: 2, steps: 1, rounds: 0, tools: 0, input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
		]);
	});

	test("each sentence goes out as soon as it's checked, before the stream ends", async () => {
		const fake = fakeStream({ content: [text("First one here. Second one here.")], chunk: 3 });
		const g = ask("q", src(), { today: TODAY, model: claudeModel(fake.stream, () => {}) });
		let e = await g.next();
		while (!e.done && e.value.type !== "text") e = await g.next();
		expect(e.value).toEqual({ type: "text", id: "t1", delta: "First one here." });
		expect(fake.served[0]).toBeLessThan(fake.total[0]!);
		await g.return(undefined);
	});

	test("one tool, then the reply: the tool line and widget come before the words", async () => {
		const { ev, fake } = await run("how far have you gone, all told?", [
			{ content: [use("rides", ALL)] },
			{ content: [text("I've ridden 552.3 miles over 125 rides. That's a lot of docks.")] },
		]);
		expect(types(ev)).toEqual(["start", "tool:running", "tool:done", "widget", "doodle", "text", "text", "done"]);
		expect(ev[1]).toEqual({ type: "tool", id: "c1", name: "rides", args: {}, state: "running" });
		expect(ev[3]).toMatchObject({ type: "widget", id: "w1", tool: "c1", kind: "stat" });
		expect(words(ev)).toBe("I've ridden 552.3 miles over 125 rides. That's a lot of docks.");
		// The second request: the assistant turn as it came, then its result.
		const [, second] = fake.sent;
		expect(second!.messages[1]).toEqual({ role: "assistant", content: [use("rides", ALL)] });
		const results = second!.messages[2]!.content as Anthropic.Beta.BetaToolResultBlockParam[];
		expect(results).toHaveLength(1);
		expect(results[0]).toMatchObject({ type: "tool_result", tool_use_id: "toolu_rides" });
		expect(results[0]!.is_error).toBeUndefined();
		expect(JSON.parse(results[0]!.content as string).summary).toBe(await template(ALL));
	});

	test("two calls in one turn (October vs November): both run, both widgets, one message of results", async () => {
		const oct = { month: "2026-10", view: "total" };
		const nov = { month: "2026-11", view: "total" };
		const { ev, fake } = await run("did you ride more in october or november?", [
			{ content: [use("rides", oct, "a"), use("rides", nov, "b")] },
			{ content: [text("I rode more in October than in November.")] },
		]);
		expect(types(ev)).toEqual(["start", "tool:running", "tool:running", "tool:done", "widget", "doodle", "tool:done", "widget", "text", "done"]);
		const widgets = ev.filter((e) => e.type === "widget");
		expect(widgets.map((w) => [w.id, w.tool, (w.data as { title: string }).title])).toEqual([
			["w1", "c1", "bay wheels · October 2026"],
			["w2", "c2", "bay wheels · November 2026"],
		]);
		const results = fake.sent[1]!.messages[2]!.content as Anthropic.Beta.BetaToolResultBlockParam[];
		expect(results.map((r) => r.tool_use_id)).toEqual(["a", "b"]);
		expect(JSON.parse(results[1]!.content as string).summary).toBe(await template(nov));
	});

	test("a tool that fails: its line ends in error, the model is told, and its words still show", async () => {
		const { ev, fake } = await run("how far?", [
			{ content: [use("rides", ALL)] },
			{ content: [text("My ride log is empty right now, so I can't say.")] },
		], { load: broken });
		expect(types(ev)).toEqual(["start", "tool:running", "tool:error", "text", "done"]);
		const results = fake.sent[1]!.messages[2]!.content as Anthropic.Beta.BetaToolResultBlockParam[];
		expect(results[0]!.is_error).toBe(true);
		expect(words(ev)).toBe("My ride log is empty right now, so I can't say.");
	});

	test("an ungrounded second sentence: the first stays, the rest is dropped and the stream stopped", async () => {
		const { ev, fake, reply } = await run("how far?", [
			{ content: [use("rides", ALL)] },
			{ content: [text("I've ridden 552.3 miles. That's 900 more than my brother. He rides a lot. Really.")], chunk: 5 },
		]);
		expect(texts(ev).map((e) => e.delta)).toEqual(["I've ridden 552.3 miles."]);
		expect(fake.aborted[1]).toBe(true);
		expect(fake.served[1]).toBeLessThan(fake.total[1]!);
		expect(reply).toEqual([expect.objectContaining({ used: "model", reason: "ungrounded", ungrounded: ["900"], sentences: 1 })]);
		expect(reply[0]).toMatchObject({ input_tokens: 20, output_tokens: 10 });
	});

	test("an ungrounded first sentence: the template's words instead", async () => {
		const { ev, fake, reply } = await run("how far?", [
			{ content: [use("rides", ALL)] },
			{ content: [text("I've ridden 2,000 miles since Dec 3. Wow.")] },
		]);
		expect(texts(ev)).toEqual([{ type: "text", id: "t1", delta: await template(ALL) }]);
		expect(fake.aborted[1]).toBe(true);
		expect(reply).toEqual([expect.objectContaining({ used: "template", reason: "ungrounded", ungrounded: ["Dec 3", "2,000"], sentences: 0 })]);
	});

	test("a refusal: the template after tools, \"couldn't answer\" before any", async () => {
		let r = await run("how far?", [{ content: [use("rides", ALL)] }, { content: [text("I can")], stop_reason: "refusal" }]);
		expect(words(r.ev)).toBe(await template(ALL));
		expect(r.reply).toEqual([expect.objectContaining({ used: "template", reason: "refusal" })]);
		r = await run("hello", [{ content: [], stop_reason: "refusal" }]);
		expect(types(r.ev)).toEqual(["start", "text", "suggest", "done"]);
		expect(words(r.ev)).toBe(NO_ANSWER);
	});

	test("max_tokens: whole sentences stay, the cut one is dropped, and a cut tool call never runs", async () => {
		let r = await run("how far?", [
			{ content: [use("rides", ALL)] },
			{ content: [text("I've ridden 552.3 miles. Most of them in")], stop_reason: "max_tokens" },
		]);
		expect(texts(r.ev).map((e) => e.delta)).toEqual(["I've ridden 552.3 miles."]);
		expect(r.reply).toEqual([expect.objectContaining({ used: "model", reason: "max_tokens", sentences: 1 })]);
		r = await run("how far?", [{ content: [use("rides", ALL)], stop_reason: "max_tokens" }]);
		expect(r.ev.some((e) => e.type === "tool")).toBe(false);
		expect(words(r.ev)).toBe(NO_ANSWER);
	});

	test("an empty reply after tools gets the template; with none, the shrug", async () => {
		let r = await run("how far?", [{ content: [use("rides", ALL)] }, { content: [] }]);
		expect(words(r.ev)).toBe(await template(ALL));
		expect(r.reply).toEqual([expect.objectContaining({ used: "template", reason: "empty" })]);
		r = await run("favorite food?", [{ content: [] }]);
		expect(types(r.ev)).toEqual(["start", "heading", "text", "suggest", "done"]);
	});

	test("a reply over the length cap stops at the sentence that would pass it", async () => {
		const long = `${"word ".repeat(100).trim()}.`;
		const { ev, reply } = await run("talk to me", [{ content: [text(`Short first. ${long} ${long}`)] }]);
		expect(words(ev)).toBe(`Short first. ${long}`);
		expect(reply).toEqual([expect.objectContaining({ used: "model", reason: "too_long", sentences: 2 })]);
	});

	test("a stream that goes quiet mid-reply: what was shown stays, the stream is stopped", async () => {
		const { ev, fake, reply } = await run(
			"how far?",
			[{ content: [use("rides", ALL)] }, { content: [text("I've ridden 552.3 miles. And then")], chunk: 25, hangAfter: 4 }],
			{ opts: { idleMs: 30 } },
		);
		expect(texts(ev).map((e) => e.delta)).toEqual(["I've ridden 552.3 miles."]);
		expect(fake.aborted[1]).toBe(true);
		expect(reply).toEqual([expect.objectContaining({ used: "model", reason: "timeout", sentences: 1 })]);
	});

	test("the turn's deadline: past it mid-stream, the template; before the first token, \"couldn't answer\"", async () => {
		let r = await run("how far?", [{ content: [use("rides", ALL)] }, { content: [text("I've ridden")], hangAfter: 2 }], {
			opts: { deadlineMs: 60 },
		});
		expect(words(r.ev)).toBe(await template(ALL));
		expect(r.fake.aborted[1]).toBe(true);
		expect(r.reply).toEqual([expect.objectContaining({ used: "template", reason: "timeout" })]);
		r = await run("hello", [{ content: [text("Hi.")], hangAfter: 0 }], { opts: { deadlineMs: 40 } });
		expect(words(r.ev)).toBe(NO_ANSWER);
	});

	test("a model that keeps calling tools: three rounds, then one that may only write, then the template", async () => {
		const again = (n: number): Step => ({ content: [use("rides", ALL, `t${n}`)] });
		const { ev, fake, reply, usage } = await run("how far?", [again(1), again(2), again(3), again(4)]);
		expect(MAX_ROUNDS).toBe(3);
		expect(fake.sent).toHaveLength(4);
		expect(fake.sent.slice(0, 3).map((p) => p.tool_choice)).toEqual([undefined, undefined, undefined]);
		expect(fake.sent[3]!.tool_choice).toEqual({ type: "none" });
		expect(ev.filter((e) => e.type === "tool" && e.state === "done").map((e) => (e as { id: string }).id)).toEqual(["c1", "c2", "c3"]);
		// One sticker an answer, however many widgets.
		expect(ev.filter((e) => e.type === "doodle")).toHaveLength(1);
		const t = await template(ALL);
		expect(texts(ev)).toEqual([{ type: "text", id: "t1", delta: [t, t, t].join(" ") }]);
		expect(reply).toEqual([expect.objectContaining({ used: "template", reason: "tool_cap", rounds: 3, steps: 4, tools: 3 })]);
		expect(usage.map((u) => u.step)).toEqual([0, 1, 2, 3]);
	});

	test("about asks for the fixed who-am-I answer, with no second request", async () => {
		const { ev, fake } = await run("who are you?", [{ content: [use("about", {})] }]);
		expect(types(ev)).toEqual(["start", "heading", "text", "suggest", "done"]);
		expect(fake.sent).toHaveLength(1);
	});

	test("a call that doesn't fit is answered with an error, not run, and the model goes on", async () => {
		const { ev, fake } = await run("rides in 1999?", [
			{ content: [use("rides", { month: "1999-01", view: "total" }), use("weather", {}, "w")] },
			{ content: [text("My log doesn't go back that far.")] },
		]);
		expect(ev.some((e) => e.type === "tool")).toBe(false);
		const results = fake.sent[1]!.messages[2]!.content as Anthropic.Beta.BetaToolResultBlockParam[];
		expect(results.map((r) => [r.tool_use_id, r.is_error])).toEqual([["toolu_rides", true], ["w", true]]);
		expect(words(ev)).toBe("My log doesn't go back that far.");
	});

	test("an API error before anything: \"couldn't answer\"; after tools: the template", async () => {
		let r = await run("hello", [{ error: new Error("overloaded") }]);
		expect(words(r.ev)).toBe(NO_ANSWER);
		expect(r.reply).toEqual([expect.objectContaining({ used: "template", reason: "error" })]);
		r = await run("how far?", [{ content: [use("rides", ALL)] }, { error: new Error("overloaded") }]);
		expect(words(r.ev)).toBe(await template(ALL));
	});

	test("a visitor who leaves mid-reply stops the model's stream", async () => {
		const fake = fakeStream({ content: [text("One. Two. Three. Four.")], chunk: 2 });
		const lines: string[] = [];
		const g = ask("q", src(), { today: TODAY, model: claudeModel(fake.stream, (l) => lines.push(l)) });
		let e = await g.next();
		while (!e.done && e.value.type !== "text") e = await g.next();
		await g.return(undefined);
		expect(fake.aborted[0]).toBe(true);
		expect(lines.map((l) => JSON.parse(l)).at(-1)).toMatchObject({ event: "claude_reply", used: "model", reason: "left", sentences: 1 });
	});

	test("after a server-side fallback, only the fallback model's tool calls run and go back", async () => {
		const declined = [{ type: "thinking", thinking: "", signature: "s" }, use("rides", { month: "2026-10", view: "total" }, "old")];
		const fallback = { type: "fallback", from: { model: "claude-sonnet-5-5" }, to: { model: "claude-sonnet-5" } };
		const { ev, fake } = await run("how far?", [
			{ content: [...declined, fallback, use("rides", ALL, "new")] as never },
			{ content: [text("I've ridden 552.3 miles.")] },
		]);
		expect(ev.filter((e) => e.type === "tool" && e.state === "done")).toHaveLength(1);
		const second = fake.sent[1]!.messages;
		expect(second[1]).toEqual({ role: "assistant", content: [fallback, use("rides", ALL, "new")] });
		expect((second[2]!.content as Anthropic.Beta.BetaToolResultBlockParam[]).map((r) => r.tool_use_id)).toEqual(["new"]);
	});

	test("one usage line per request, with its step; one reply line per turn", async () => {
		const usage = (read: number, write: number) => ({ input_tokens: 40, output_tokens: 25, cache_creation_input_tokens: write, cache_read_input_tokens: read });
		const { usage: u, reply } = await run("how far, really?", [
			{ content: [use("rides", ALL)], usage: usage(0, 900) },
			{ content: [text("I've ridden 552.3 miles.")], usage: usage(900, 0) },
		]);
		expect(u).toEqual([
			{ event: "claude_usage", step: 0, model: "claude-sonnet-5-5", stop_reason: "tool_use", aborted: false, input_tokens: 40, cache_creation_input_tokens: 900, cache_read_input_tokens: 0, output_tokens: 25 },
			{ event: "claude_usage", step: 1, model: "claude-sonnet-5-5", stop_reason: "end_turn", aborted: false, input_tokens: 40, cache_creation_input_tokens: 0, cache_read_input_tokens: 900, output_tokens: 25 },
		]);
		expect(reply).toEqual([
			{ event: "claude_reply", used: "model", sentences: 1, steps: 2, rounds: 1, tools: 1, input_tokens: 80, output_tokens: 50, cache_read_input_tokens: 900, cache_creation_input_tokens: 900 },
		]);
	});
});

/** One turn of a conversation: the question asked with `history`, its
 *  events, what the model was sent, and the turn as the transcript keeps it. */
async function turnOf(q: string, history: Transcript, steps: Step[], opts: { model?: boolean } = {}) {
	const fake = fakeStream(...steps);
	let kept: TranscriptTurn | null = null;
	const ev: AskEvent[] = [];
	const model = opts.model === false ? undefined : claudeModel(fake.stream, () => {});
	for await (const e of ask(q, src(), { today: TODAY, model, history, onTurn: (t) => ((kept = t), []) })) ev.push(checkEvent(e));
	expect(ev.at(-1)).toEqual({ type: "done" });
	return { ev, fake, kept: kept as TranscriptTurn | null };
}
type Marked = { cache_control?: unknown };
const markedAt = (messages: Anthropic.Beta.BetaMessageParam[]) =>
	messages.flatMap((m, i) => (Array.isArray(m.content) ? (m.content as Marked[]).flatMap((b, j) => (b.cache_control ? [[i, j]] : [])) : []));

describe("a conversation", () => {
	const BY_DAY = { month: "all", view: "by_day", weeks_ago: 0 };
	test("follow-ups: lifetime, then this week, then the week before", async () => {
		// Turn 1: lifetime.
		const one = await turnOf("how far have you gone, all told?", [], [
			{ content: [use("rides", ALL)] },
			{ content: [text("I've ridden 552.3 miles over 125 rides.")] },
		]);
		// (A copy: bun's toMatchObject leaves its matchers in what it checks.)
		expect(structuredClone(one.kept)).toMatchObject({
			q: "how far have you gone, all told?",
			rounds: [{ calls: [{ name: "rides", input: { month: "all", view: "total", weeks_ago: 0 } }], results: [{ content: expect.stringContaining('"summary"') }] }],
			a: "I've ridden 552.3 miles over 125 rides.",
		});
		const h1 = [one.kept!];

		// Turn 2: "and this week?" reads turn 1 first, and calls by_day.
		const week = await template({ view: "by_day" });
		const two = await turnOf("and this week?", h1, [{ content: [use("rides", BY_DAY, "w0")] }, { content: [text(week)] }]);
		const sent2 = two.fake.sent[0]!.messages;
		expect(sent2.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant", "user"]);
		expect(sent2[0]!.content).toBe(fenced("how far have you gone, all told?"));
		expect(sent2[4]!.content).toBe(`Today is ${TODAY}.\n\n${fenced("and this week?")}`);
		expect(two.ev.find((e) => e.type === "tool")).toMatchObject({ name: "rides", args: { view: "by_day" } });
		expect(two.kept!.rounds[0]!.calls[0]!.input).toEqual(BY_DAY);
		expect(two.kept!.a).toBe(week);
		const h2 = [...h1, two.kept!];

		// Turn 3: "and the week before?" calls by_day with weeks_ago 1.
		const three = await turnOf("and the week before?", h2, [
			{ content: [use("rides", { ...BY_DAY, weeks_ago: 1 }, "w1")] },
			{ content: [text("The week before was quieter.")] },
		]);
		expect(three.fake.sent[0]!.messages).toHaveLength(9);
		expect(three.ev.find((e) => e.type === "tool")).toMatchObject({ args: { view: "by_day", weeks_ago: 1 } });
		const card = three.ev.find((e) => e.type === "widget")!;
		expect((card as { data: { title: string } }).data.title).toBe("bay wheels · Nov 28–Dec 4");
		expect(three.kept!.rounds[0]!.calls[0]!.input).toEqual({ ...BY_DAY, weeks_ago: 1 });
	});

	test("a follow-up may restate an earlier turn's figure without calling a tool again", async () => {
		const one = await turnOf("how far all told?", [], [{ content: [use("rides", ALL)] }, { content: [text("I've ridden 552.3 miles.")] }]);
		const two = await turnOf("say that again?", [one.kept!], [{ content: [text("Like I said, 552.3 miles over 125 rides.")] }]);
		expect(words(two.ev)).toBe("Like I said, 552.3 miles over 125 rides.");
		// Without the history it's made up, and dropped.
		const alone = await turnOf("say that again?", [], [{ content: [text("Like I said, 552.3 miles over 125 rides.")] }]);
		expect(words(alone.ev)).not.toContain("552.3");
	});

	test("an earlier model reply's own numbers never ground: only tool results do", async () => {
		const history: Transcript = [{ q: "how far?", rounds: [], a: "I've ridden 9999 miles." }];
		const two = await turnOf("again?", history, [{ content: [text("I've ridden 9999 miles.")] }]);
		expect(words(two.ev)).not.toContain("9999");
	});

	test("cache: tools and system as for one turn, and a breakpoint at the end of the earlier turns", async () => {
		const one = await turnOf("how far all told?", [], [{ content: [use("rides", ALL)] }, { content: [text("I've ridden 552.3 miles.")] }]);
		const two = await turnOf("and this week?", [one.kept!], [{ content: [use("rides", BY_DAY)] }, { content: [text("A good week.")] }]);
		const base = request(TODAY);
		for (const sent of [...one.fake.sent, ...two.fake.sent]) {
			expect(JSON.stringify(sent.tools)).toBe(JSON.stringify(base.tools));
			expect(JSON.stringify(sent.system)).toBe(JSON.stringify(base.system));
		}
		// One turn: no history, no breakpoint in the messages.
		expect(markedAt(one.fake.sent[0]!.messages)).toEqual([]);
		// The follow-up's every step: the breakpoint on the last block of the
		// earlier turns (message 3, the answer), never on its own messages.
		for (const sent of two.fake.sent) expect(markedAt(sent.messages)).toEqual([[3, 0]]);
		expect(two.fake.sent[1]!.messages).toHaveLength(7);
		// The earlier turns render the same in every step: a cache prefix.
		expect(JSON.stringify(two.fake.sent[1]!.messages.slice(0, 4))).toBe(JSON.stringify(two.fake.sent[0]!.messages.slice(0, 4)));
		// At most four breakpoints: the system prompt's and the history's.
		const all = JSON.stringify(two.fake.sent[1]).match(/cache_control/g) ?? [];
		expect(all).toHaveLength(2);
	});

	test("a clicked suggestion joins the conversation: its fixed call is a round", async () => {
		const one = await turnOf("how far have you biked?", [], [], { model: false });
		expect(one.fake.sent).toHaveLength(0);
		expect(structuredClone(one.kept!.rounds)).toEqual([{ calls: [{ name: "rides", input: { month: "all", view: "total", weeks_ago: 0 } }], results: [{ content: expect.any(String) }] }]);
		expect(one.kept!.a).toBe(await template({}));
		const two = await turnOf("and in november?", [one.kept!], [
			{ content: [use("rides", { month: "2026-11", view: "total", weeks_ago: 0 })] },
			{ content: [text("Less than October.")] },
		]);
		expect(two.fake.sent[0]!.messages[1]).toMatchObject({ role: "assistant", content: [{ type: "tool_use", name: "rides" }] });
	});

	test("the help answer is kept as shown, with its heading", async () => {
		const one = await turnOf("help", [], [], { model: false });
		expect(one.kept!.rounds).toEqual([]);
		expect(one.kept!.a).toStartWith("I'm an uploaded copy of Tristan, and so far I know");
	});

	test("the visitor leaving (the signal) stops the model's stream at once, mid-wait", async () => {
		const fake = fakeStream({ content: [use("rides", ALL)] }, { content: [text("I've ridden")], hangAfter: 2 });
		const lines: string[] = [];
		const ctl = new AbortController();
		const g = ask("how far?", src(), { today: TODAY, signal: ctl.signal, model: claudeModel(fake.stream, (l) => lines.push(l), { idleMs: 60_000 }) });
		const seen: AskEvent[] = [];
		const all = (async () => {
			for await (const e of g) seen.push(e);
		})();
		while (fake.sent.length < 2) await new Promise((r) => setTimeout(r, 1));
		await new Promise((r) => setTimeout(r, 5));
		const t0 = Date.now();
		ctl.abort();
		await all;
		expect(Date.now() - t0).toBeLessThan(500);
		expect(fake.aborted[1]).toBe(true);
		expect(lines.map((l) => JSON.parse(l)).at(-1)).toMatchObject({ event: "claude_reply", reason: "left" });
	});
});
