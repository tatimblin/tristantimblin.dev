import { describe, expect, test } from "bun:test";
import type Anthropic from "@anthropic-ai/sdk";
import { ask, NO_ANSWER } from "../core/ask";
import { checkEvent, type AskEvent } from "../core/events";
import { memoryLoader, type Load } from "../core/source";
import { REGISTRY } from "../capabilities";
import { claudeModel, MAX_ROUNDS, type ConverseOptions } from "./converse";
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
