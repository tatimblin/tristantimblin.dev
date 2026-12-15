import { describe, expect, test } from "bun:test";
import type { AskEvent } from "@whois/chat-protocol/events";
import { EMOJI_ONLY, NOT_YET, SHRUGS, stepOf, WORDS } from "@whois/chat-protocol/voice";
import { REGISTRY } from "../capabilities";
import { ask } from "./ask";
import { memoryLoader } from "./source";
import { headlineOf, voiceLine } from "./voice";

const TODAY = "2026-12-14";
const load = memoryLoader(() => "");
const said = async (q: string, step: number, model?: () => AsyncGenerator<AskEvent>) => {
	const out: AskEvent[] = [];
	for await (const e of ask(q, load, { today: TODAY, step: stepOf(step), ...(model ? { model } : {}) })) out.push(e);
	return out;
};
const words = (ev: AskEvent[]) => ev.flatMap((e) => (e.type === "text" ? [e.delta] : [])).join("");

describe("the emoji voice", () => {
	const bike = REGISTRY.emojiOf("rides")!;
	test("every topic has a key on the row, named by the question it asks", () => {
		const keys = REGISTRY.emojiKeys();
		expect(keys.map((k) => k.emoji)).toEqual(expect.arrayContaining(["🚲", "🎧", "👋", "🎨"]));
		for (const k of keys) expect(REGISTRY.isSuggestion(k.emoji, TODAY)).toBe(true);
		for (const c of REGISTRY.topical) expect(c.emoji).toBeDefined();
	});
	test("a step names a voice: the mood, then the key and a word, then the headline and the key", () => {
		const stat = { kind: "stat", v: 1, data: { title: "bike", display: "552.3", unit: "mi" }, text: "" };
		expect(voiceLine(bike, 0, [stat])).toBe(bike.mood);
		expect(voiceLine(bike, 1, [stat])).toBe(`🚲 ${bike.word}`);
		expect(voiceLine(bike, 2, [stat])).toBe("552.3 mi 🚲");
		expect(voiceLine(bike, 2, [])).toBe(`🚲 ${bike.word}`);
		expect(() => voiceLine(bike, WORDS, [])).toThrow();
	});
	test("headlines, by kind", () => {
		expect(headlineOf({ kind: "tally", v: 1, data: { display: "3", value: 3, unit: { one: "day", other: "days" } }, text: "" })).toBe("3 days");
		expect(headlineOf({ kind: "film", v: 1, data: { film: "Sinners" }, text: "" })).toBe("Sinners");
		expect(headlineOf({ kind: "list", v: 1, data: { items: [1, 2] }, text: "" })).toBe("2");
		expect(headlineOf({ kind: "quote", v: 2, data: { text: "x" }, text: "" })).toBeNull();
	});
	test("below WORDS: the key's answer in emoji, the same card, and no model", async () => {
		const model = async function* (): AsyncGenerator<AskEvent> {
			throw new Error("no model below WORDS");
		};
		const ev = await said("🎨🌙", 0, model);
		expect(words(ev)).toBe("🎨✅");
		expect(ev.find((e) => e.type === "widget")).toMatchObject({ kind: "theme", data: { preset: "night" } });
		expect(words(await said("🎨 ☁", 2, model))).toBe("sky 🎨");
		expect(words(await said("🦖", 1, model))).toBe(SHRUGS[1]);
		expect(words(await said("hello", 1, model))).toBe(NOT_YET);
	});
	test("at WORDS, the ordinary answer: an emoji question gets its template sentence", async () => {
		expect(words(await said("🎨🍵", WORDS))).toBe("Switched to matcha.");
	});
	test("a step out of range is words; emoji-only takes no digits or letters", () => {
		expect(stepOf(7)).toBe(WORDS);
		expect(stepOf("1")).toBe(WORDS);
		expect(stepOf(1)).toBe(1);
		expect(EMOJI_ONLY.test("🚲 🔙")).toBe(true);
		expect(EMOJI_ONLY.test("🚲 2")).toBe(false);
		expect(EMOJI_ONLY.test("hi")).toBe(false);
	});
});
