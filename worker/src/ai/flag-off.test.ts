// CHAT_SHOW off is byte for byte the loop before show: the same requests
// (tools, system prompt, tool_choice, messages) and the same events, on a
// spread of turns: one tool, two, a fan-out, the last step's cap, a
// decline, a fallback to the template, a follow-up, a suggestion (no
// model), help. The snapshot was written on PR 3's code (97c2fdaa), before
// show existed, and this file's scenarios ran there unchanged.

import { readFileSync } from "node:fs";
import { describe, expect, test } from "bun:test";
import { ask } from "../core/ask";
import { checkEvent, type AskEvent } from "@whois/chat-protocol/events";
import { memoryLoader, type Load } from "../core/source";
import { claudeModel } from "./converse";
import type { Transcript } from "@whois/chat-protocol/transcript";
import { fakeStream, text, use, type Step } from "../../test-support/fake-stream";
import { rideStub, stubLive } from "../../test-support/data-stub";

const TODAY = "2026-12-12";
const CSV = readFileSync(new URL("../../../src/data/bike-stats.csv", import.meta.url), "utf8");
const POSTS = readFileSync(new URL("../../../src/data/posts.json", import.meta.url), "utf8");
const load: Load = memoryLoader(() => POSTS, { live: stubLive(), rpc: rideStub(CSV) });
const RIDES = { source: "rides", metric: "miles", by: "total", period: "all_time" };

async function turn(q: string, steps: Step[], history: Transcript = []) {
	const fake = fakeStream(...steps);
	const ev: AskEvent[] = [];
	for await (const e of ask(q, load, { today: TODAY, history, model: claudeModel(fake.stream, () => {}) })) ev.push(checkEvent(e));
	// The tools and the system prompt by their hashes (the prompt's posts
	// contents follow the index; claude.test.ts pins the rules' own hash).
	const sha = (s: string) => new Bun.CryptoHasher("sha256").update(s).digest("hex");
	const sent = fake.sent.map((p) => ({ ...p, tools: sha(JSON.stringify(p.tools)), system: (p.system as { text: string }[]).map((b) => ({ ...b, text: sha(b.text) })) }));
	return { ev, sent };
}

describe("CHAT_SHOW off: the loop as it was", () => {
	test("one tool, then words", async () => {
		expect(await turn("how far have you biked, all told?", [{ content: [use("stats", RIDES, "toolu_1")] }, { content: [text("I've ridden a lot.")] }])).toMatchSnapshot();
	});
	test("a fan-out across sources, then no words: the cards alone", async () => {
		const calls = [use("stats", RIDES, "toolu_1"), use("now", { source: "music" }, "toolu_2"), use("stats", { source: "code", metric: "contributions", by: "total" }, "toolu_3"), use("list", { source: "movies", sort: "newest" }, "toolu_4")];
		expect(await turn("how was your week?", [{ content: calls }, { content: [] }])).toMatchSnapshot();
	});
	test("three rounds, then the step that may only write, then the template", async () => {
		const r = (i: number) => ({ content: [use("stats", RIDES, `toolu_${i}`)] });
		expect(await turn("keep going", [r(1), r(2), r(3), { content: [use("stats", RIDES, "toolu_4")] }])).toMatchSnapshot();
	});
	test("decline", async () => {
		expect(await turn("favorite color?", [{ content: [text("Hmm."), use("decline", { reason: "not_uploaded", subject: "favorite-color" })] }])).toMatchSnapshot();
	});
	test("an ungrounded reply falls back to the template", async () => {
		expect(await turn("how far?", [{ content: [use("stats", RIDES, "toolu_1")] }, { content: [text("I've ridden 99,999 miles.")] }])).toMatchSnapshot();
	});
	test("a follow-up reads the earlier turn", async () => {
		const history: Transcript = [{ q: "how far have you biked?", rounds: [{ calls: [{ name: "rides", input: { verb: "stats", metric: "miles", by: "total", period: "all_time" } }], results: [{ content: '{"summary":"x"}' }] }], a: "A lot." }];
		expect(await turn("and this week?", [{ content: [use("stats", { ...RIDES, by: "day" }, "toolu_1")] }, { content: [text("A good week.")] }], history)).toMatchSnapshot();
	});
	test("a suggestion and help: no model", async () => {
		expect([await turn("how far have you biked?", []), await turn("help", [])]).toMatchSnapshot();
	});
});
