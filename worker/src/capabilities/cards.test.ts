// The sources moved to card@1 draw nothing else: every widget their views
// make, late ones too, is a card@1 the protocol's check reads (its
// defaults, a figure's `exact`, filled in). ~/.claude/plans/blocks-impl.md,
// PR 2; PR 3 widens it to every source.

import { readFileSync } from "node:fs";
import { describe, expect, test } from "bun:test";
import { checkEvent } from "@whois/chat-protocol/events";
import { REGISTRY } from ".";
import { testLoader } from "../../test-support/data-stub";

const TODAY = "2026-12-12";
const INDEX = readFileSync(new URL("../../../src/data/posts.json", import.meta.url), "utf8");
const load = testLoader({ today: TODAY, text: (name) => (name === "posts.json" ? INDEX : "") });

/** Each source's views, as the model calls them. */
const VIEWS: Record<string, Record<string, unknown>[]> = {
	posts: [{ query: "dashboards" }, { sort: "newest", limit: 3 }, { kind: "demo", sort: "newest", limit: 1 }],
	writing: [{ question: "", posts: ["subhumans"] }],
	quote: [{ quotes: [{ post: "no-honey-we-have-a-dashboard-at-home", text: "" }] }],
	cursive: [{ about: "places", order: "best" }, { about: "places", order: "newest", limit: 1 }],
	readers: [
		{ verb: "stats", metric: "visitors", by: "total" },
		{ verb: "stats", metric: "visitors", by: "day", period: "this_year" },
		{ verb: "list", sort: "top", period: "all_time" },
	],
	movies: [{ verb: "now" }, { verb: "list", sort: "newest" }, { verb: "find", query: "Avatar" }, { verb: "find", query: "dune" }],
};

describe("posts, quote, writing, cursive, readers and movies draw only card@1", () => {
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
			expect(widgets.length).toBeGreaterThan(0);
			for (const w of widgets) {
				expect(`${w.kind}@${w.v}`).toBe("card@1");
				const e = { type: "widget" as const, id: "w1", status: "ready" as const, ...w };
				expect(checkEvent(e)).toMatchObject(e);
			}
		});
});
