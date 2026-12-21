import { describe, expect, test } from "bun:test";
import type { SessionView } from "@whois/chat-protocol/session";
import { draftCase, idOf, transcript, turnsOf } from "./pull";

const ID = "JG1f-B9Boxh2OdVaAIwJow";
const session: SessionView = {
	type: "view",
	view: {},
	expiresAt: 1_800_000_000_000,
	turns: [
		{
			n: 1,
			q: "how was the gym today?",
			done: true,
			events: [
				{ type: "start", v: 2, id: "m1" },
				{ type: "tool", id: "c1", name: "lifting", args: { verb: "list", sort: "newest" }, state: "done" },
				{ type: "text", id: "p1", delta: "Legs and abs today." },
				{ type: "done" },
			],
		},
		{
			n: 2,
			q: "what's next?",
			done: true,
			events: [
				{ type: "start", v: 2, id: "m1" },
				{ type: "tool", id: "c1", name: "movies", args: { verb: "now" }, state: "done" },
				{ type: "text", id: "p1", delta: "Dune." },
				{ type: "done" },
			],
		},
	],
} as SessionView;

describe("session:pull", () => {
	test("an id, bare or in a link", () => {
		expect(idOf(ID)).toBe(ID);
		expect(idOf(`https://tristantimblin.dev/?s=${ID}`)).toBe(ID);
		expect(idOf("not an id")).toBeNull();
	});
	test("the transcript: each question, its tools and its words", () => {
		const t = transcript(session, turnsOf(session, "2026-12-19"));
		expect(t).toContain("❯ how was the gym today?");
		expect(t).toContain('▸ lifting({"verb":"list","sort":"newest"})');
		expect(t).toContain("“Dune.”");
	});
	test("a draft case: earlier turns as answered, the last one to fill in", () => {
		const c = draftCase(ID, turnsOf(session, "2026-12-19"), 2);
		expect(c).toContain('q: "how was the gym today?"');
		expect(c).toContain('{ name: "lifting", args: {"verb":"list","sort":"newest"} }');
		expect(c).toContain("tools: [[/* TODO */]]");
	});
});
