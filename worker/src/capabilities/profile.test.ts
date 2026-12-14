import { describe, expect, test } from "bun:test";
import { z } from "zod";
import { REGISTRY } from ".";
import { ask } from "../core/ask";
import { defineCapability, defineRegistry, MAX_FOLLOWUP_LABEL, MAX_FOLLOWUPS, type ToolCall } from "../core/capability";
import { checkEvent, type AskEvent } from "@whois/chat-protocol/events";
import { memoryLoader } from "../core/source";
import { list } from "@whois/chat-protocol/cards";
import { PROFILE, PROFILE_TOPICS, profileFacts, profileText } from "./profile";
import { unknownNames } from "../ai/grounding";
import { rideStub } from "../../test-support/data-stub";

const TODAY = "2026-12-12";
const CSV = "date,rides,distance,duration\n2026-10-01,90,480.0,190000\n2026-11-01,100,500.0,200000\n2026-11-30,120,540.0,214400\n2026-12-11,125,552.3,218000\n";
const src = memoryLoader(() => "", { rpc: rideStub(CSV), live: { spotify: async () => ({ playing: true, track: "New Slang", artists: "The Shins" }) } });
const ctx = { load: src, today: TODAY };

/** A call run through the registry, and the follow-ups it offers. */
async function after(...calls: { name: string; input: Record<string, unknown> }[]) {
	const ran = [];
	for (const c of calls) ran.push(await REGISTRY.run(REGISTRY.call(c.name, c.input, TODAY)!, ctx));
	return REGISTRY.followups(ran, TODAY);
}
const labels = (xs: { label: string }[]) => xs.map((x) => x.label);

describe("profile", () => {
	test("each topic: a template sentence grounded in the facts, and a list card with links", async () => {
		for (const topic of PROFILE_TOPICS) {
			const out = await REGISTRY.run({ name: "profile", input: { topic } }, ctx);
			expect(out.ok).toBe(true);
			expect(out.text).toBe(profileText(topic));
			// The template names nothing the facts don't.
			expect(unknownNames(out.text, out.facts)).toEqual([]);
			expect(out.widgets[0]?.kind).toBe("list");
			const data = list.schema.parse(out.widgets[0]!.data);
			expect(data.title).toBe(`tristan · ${topic}`);
			for (const i of data.items) if (i.href) expect(i.href).toStartWith("https://");
		}
		const links = list.schema.parse((await REGISTRY.run({ name: "profile", input: { topic: "links" } }, ctx)).widgets[0]!.data);
		expect(links.items.map((i) => i.label)).toEqual(["site", "posts", "about", "GitHub", "LinkedIn", "Bluesky"]);
	});

	test("seeded only from what the site publishes", () => {
		expect(PROFILE.name).toBe("Tristan Timblin");
		expect(PROFILE.based).toBe("San Francisco");
		expect(profileFacts()).toContain("https://github.com/tatimblin");
		// Not published, so not here: the profile never says where he works now.
		expect(JSON.stringify(PROFILE)).not.toMatch(/employer|hometown|education/i);
	});

	test("a topic outside the list doesn't fit the tool: that's decline's", () => {
		expect(REGISTRY.call("profile", { topic: "education" }, TODAY)).toBeNull();
		expect(REGISTRY.call("profile", { topic: "work", extra: 1 }, TODAY)).toBeNull();
	});

	test("the suggestion and the topic questions answer for free", async () => {
		for (const q of ["what do you do?", "who is tristan?", "Where are you based", "where can I find you online?", "what is this chat?"]) {
			expect(REGISTRY.isSuggestion(q, TODAY)).toBe(true);
			const ev: AskEvent[] = [];
			for await (const e of ask(q, src, { today: TODAY })) ev.push(checkEvent(e));
			expect(ev.find((e) => e.type === "tool")).toMatchObject({ name: "profile" });
			expect(ev.find((e) => e.type === "widget")).toMatchObject({ kind: "list" });
		}
	});
});

describe("templates", () => {
	test("a month or a week in a question runs rides for free while the tool takes it", () => {
		expect(REGISTRY.suggestion("how much did you ride in October 2026?", TODAY)).toEqual({
			id: "rides.month",
			calls: [{ name: "rides", input: { month: "2026-10", view: "total", weeks_ago: 0 } }],
		});
		expect(REGISTRY.suggestion("How much did you ride 3 weeks ago", TODAY)).toEqual({
			id: "rides.week",
			calls: [{ name: "rides", input: { month: "all", view: "by_day", weeks_ago: 3 } }],
		});
		expect(REGISTRY.suggestion("how much did you ride a week ago?", TODAY)).toMatchObject({ calls: [{ input: { weeks_ago: 1 } }] });
		expect(REGISTRY.suggestion("how much did you ride this week?", TODAY)).toMatchObject({ calls: [{ input: { weeks_ago: 0, view: "by_day" } }] });
		// Out of the tool's range, or not a month: the model's.
		expect(REGISTRY.suggestion("how much did you ride in October 2019?", TODAY)).toBeNull();
		expect(REGISTRY.suggestion("how much did you ride in Smarch 2026?", TODAY)).toBeNull();
		expect(REGISTRY.suggestion("how much did you ride 40 weeks ago?", TODAY)).toBeNull();
		expect(REGISTRY.isSuggestion("how much did you ride in October 2026?", TODAY)).toBe(true);
		expect(REGISTRY.isSuggestion("how much did you ride in October 2019?", TODAY)).toBe(false);
	});
});

describe("follow-ups", () => {
	test("after a month: the month before, this week, the lifetime", async () => {
		expect(labels(await after({ name: "rides", input: { month: "2026-11" } }))).toEqual([
			"how much did you ride in October 2026?",
			"how much did you ride this week?",
			"how far have you biked?",
		]);
		// An older month: last month comes back in.
		expect(labels(await after({ name: "rides", input: { month: "2026-12" } }))).toEqual([
			"how much did you ride in November 2026?",
			"how much did you ride last month?",
			"how much did you ride this week?",
		]);
		// No month before the log starts (Oct 1, 2026).
		expect(labels(await after({ name: "rides", input: { month: "2026-10" } }))).toEqual([
			"how much did you ride last month?",
			"how much did you ride this week?",
			"how far have you biked?",
		]);
	});

	test("after 7 days: the 7 before them, last month, the lifetime", async () => {
		expect(labels(await after({ name: "rides", input: { view: "by_day" } }))).toEqual([
			"how much did you ride a week ago?",
			"how much did you ride last month?",
			"how far have you biked?",
		]);
		expect(labels(await after({ name: "rides", input: { view: "by_day", weeks_ago: 2 } }))[0]).toBe("how much did you ride 3 weeks ago?");
	});

	test("after the lifetime: this week, last month, music; after music: rides and the profile", async () => {
		expect(labels(await after({ name: "rides", input: { month: "all" } }))).toEqual([
			"how much did you ride this week?",
			"how much did you ride last month?",
			"what are you listening to?",
		]);
		expect(labels(await after({ name: "now_playing", input: {} }))).toEqual(["how far have you biked?", "what do you do?"]);
		expect(labels(await after({ name: "profile", input: { topic: "work" } }))).toEqual(["who is tristan?", "where are you based?", "where can I find you online?"]);
	});

	test("every one is capped, short, free, and never what just ran", async () => {
		const sets = await Promise.all([
			after({ name: "rides", input: { month: "all" } }, { name: "rides", input: { view: "by_day" } }),
			after({ name: "rides", input: { month: "2026-11" } }, { name: "now_playing", input: {} }),
			after({ name: "profile", input: { topic: "links" } }),
		]);
		for (const set of sets) {
			expect(set.length).toBeLessThanOrEqual(MAX_FOLLOWUPS);
			expect(new Set(labels(set)).size).toBe(set.length);
			for (const f of set) {
				expect(f.label.length).toBeLessThanOrEqual(MAX_FOLLOWUP_LABEL);
				expect(REGISTRY.suggestion(f.label, TODAY)).not.toBeNull();
			}
		}
		// Lifetime and this week both ran: neither is offered again.
		expect(labels(sets[0]!)).not.toContain("how much did you ride this week?");
		expect(labels(sets[0]!)).not.toContain("how far have you biked?");
	});

	test("a follow-up that isn't free, is too long, asks something else or repeats is dropped; none left is empty", () => {
		const bad = defineCapability({
			name: "tea",
			topic: "his tea",
			hint: "tea",
			description: "Tea.",
			input: z.object({ kind: z.enum(["green", "black"]).default("green") }).strict(),
			trust: "own",
			sources: [],
			run: ({ kind }) => kind,
			toModel: (k) => k,
			facts: () => [],
			toText: (k) => `I drink ${k} tea.`,
			toWidget: () => null,
			suggestions: [{ id: "tea.now", label: "what tea?", input: {} }],
			templates: [{ id: "tea.kind", parse: (q) => (q === "any black tea" ? { kind: "black" } : null) }],
			followups: () => [
				{ label: "any oolong tea?", input: { kind: "black" } }, // doesn't parse: not free
				{ label: "any black tea?", input: { kind: "green" } }, // parses to something else
				{ label: `any black tea${" really".repeat(10)}?`, input: { kind: "black" } }, // too long
				"tea.now", // what just ran
				"help",
				"nope",
			],
		});
		const reg = defineRegistry([bad]);
		const ran: { call: ToolCall }[] = [{ call: { name: "tea", input: { kind: "green" } } }];
		expect(reg.followups(ran, TODAY)).toEqual([]);
		// After the other kind, the suggestion is fair game.
		expect(reg.followups([{ call: { name: "tea", input: { kind: "black" } } }], TODAY).map((f) => f.label)).toEqual(["what tea?"]);
	});
});
