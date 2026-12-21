import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { REGISTRY } from ".";
import type { TurnContext } from "../core/capability";
import { memoryLoader } from "../core/source";
import type { PostEntry } from "@whois/domain/posts";
import type { EntriesData } from "@whois/chat-protocol/cards/entries";
import { MAX_QUOTES, readPosts } from "./quote";

const TODAY = "2026-12-12";
const INDEX = readFileSync(new URL("../../../src/data/posts.json", import.meta.url), "utf8");
const POSTS = JSON.parse(INDEX) as PostEntry[];
const loader = (text = INDEX) => memoryLoader((name) => (name === "posts.json" ? text : ""));
const run = async (name: string, input: Record<string, unknown>, text?: string, turn?: TurnContext) =>
	REGISTRY.run(REGISTRY.call(name, input, TODAY)!, { load: loader(text), today: TODAY, ...(turn ? { turn } : {}) });

describe("quote", () => {
	const READ = [{ name: "writing", ok: true, result: null as unknown }];
	const turnAfter = async (question: string, posts: string[] = []) => {
		const w = await run("writing", { question, posts });
		return { ran: [{ ...READ[0]!, result: w.result }], history: [] };
	};
	test("the post's own words, snapped to whole sentences, with the sentence after, a row each on one card, the most relevant post's first", async () => {
		const turn = await turnAfter("internal tools");
		const o = await run(
			"quote",
			{
				quotes: [
					{ post: "subhumans", text: "It runs as a Claude Code hooks module" },
					{ post: "no-honey-we-have-a-dashboard-at-home", text: POSTS.find((e) => e.slug === "no-honey-we-have-a-dashboard-at-home")!.passages[0]!.text.split(". ")[0]! },
				],
			},
			undefined,
			{ ...turn, ran: [...turn.ran, { name: "writing", ok: true, result: (await run("writing", { question: "", posts: ["subhumans"] })).result }] },
		);
		expect(o.ok).toBe(true);
		expect(o.widgets).toHaveLength(1);
		const rows = (o.widgets[0]!.data as EntriesData).rows;
		expect(rows.map((r) => r.slug)).toEqual(["no-honey-we-have-a-dashboard-at-home", "subhumans"]);
		expect(rows[1]!.line).toBe("It runs as a Claude Code hooks module and adds a networking layer between sessions.");
		expect(rows[1]!.next).toBeString();
	});
	test("refused, with the reason, all or none: another's words, a post not read, an ellipsis, too short", async () => {
		const turn = await turnAfter("", ["asserting-on-agent-behavior"]);
		const refused = async (quotes: { post: string; text: string }[]) => {
			const o = await run("quote", { quotes }, undefined, turn);
			expect([o.ok, o.widgets]).toEqual([false, []]);
			return JSON.parse(o.content).error as string;
		};
		expect(await refused([{ post: "asserting-on-agent-behavior", text: "I typically make everything in Open SWE agentic" }])).toMatch(/Brace Sproul \/ LangChain's words/);
		expect(await refused([{ post: "subhumans", text: "It runs as a Claude Code hooks module" }])).toMatch(/hasn't been read: call writing with it first/);
		expect(await refused([{ post: "asserting-on-agent-behavior", text: "agents … black boxes" }])).toMatch(/ellipsis/);
		expect(await refused([{ post: "asserting-on-agent-behavior", text: "agents are" }])).toMatch(/at least 5 words/);
	});
	test("the post on screen: read in an earlier turn (the transcript), so a follow-up may quote it", () => {
		const content = JSON.stringify({ summary: "x", data: { articles: [{ slug: "subhumans" }], lines: [{ slug: "mega-desk" }] } });
		const history = [{ q: "how does it work?", a: "x", rounds: [{ calls: [{ name: "writing", input: { question: "", posts: ["subhumans"] } }], results: [{ content }] }] }];
		expect(readPosts({ ran: [], history })).toEqual(["subhumans", "mega-desk"]);
		expect(readPosts({ ran: [], history: [] })).toEqual([]);
		expect(readPosts(undefined)).toBeNull();
	});
	test("a row a line (entries@1): the post's words, its ISO date, and a link to the line; the facts are the post's", async () => {
		const turn = await turnAfter("", ["subhumans"]);
		const o = await run("quote", { quotes: [{ post: "subhumans", text: "It runs as a Claude Code hooks module" }] }, undefined, turn);
		const post = POSTS.find((e) => e.slug === "subhumans")!;
		const text = "It runs as a Claude Code hooks module and adds a networking layer between sessions.";
		expect(o.widgets).toHaveLength(1);
		expect(o.widgets[0]).toMatchObject({ kind: "entries", v: 1, data: { name: "posts", rows: [{ line: text, title: post.title, date: post.date, slug: "subhumans" }] } });
		const row = (o.widgets[0]!.data as EntriesData).rows[0]!;
		expect(row.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
		expect(row.href).toStartWith("https://");
		expect(o.text).toBe(`In "${post.title}" I wrote: "${text}"`);
		expect(o.facts).toContain(text);
		expect(o.facts).toContain(post.title);
		expect(JSON.parse(o.content).data.quotes).toEqual([expect.objectContaining({ slug: "subhumans", text })]);
	});
	test("a post without a line needs no reading: the oldest, as a row with no line", async () => {
		const o = await run("quote", { quotes: [{ post: "no-honey-we-have-a-dashboard-at-home", text: "" }] }, undefined, { ran: [], history: [] });
		expect(o.ok).toBe(true);
		expect((o.widgets[0]!.data as EntriesData).rows).toEqual([
			{ title: "No Honey, We Have a Dashboard at Home", lead: "May 2023", date: "2023-05-22", href: "https://tristantimblin.dev/txt/no-honey-we-have-a-dashboard-at-home/", slug: "no-honey-we-have-a-dashboard-at-home" },
		]);
		expect(o.text).toBe('"No Honey, We Have a Dashboard at Home" (May 22, 2023).');
	});
	test("nothing read this turn or before: refused, call writing first", async () => {
		const o = await run("quote", { quotes: [{ post: "subhumans", text: "It runs as a Claude Code hooks module" }] }, undefined, { ran: [], history: [] });
		expect(o.ok).toBe(false);
		expect(o.refused).toBe("nothing has been read to quote yet: call writing first, then quote what it returned.");
	});
	test("an input that doesn't fit is refused at the call: no quotes, too many, a slug no post has, extra fields", () => {
		const q = { post: "subhumans", text: "It runs as a Claude Code hooks module" };
		for (const bad of [{ quotes: [] }, { quotes: Array(MAX_QUOTES + 1).fill(q) }, { quotes: [{ ...q, post: "no-such-post" }] }, { quotes: [{ ...q, why: "x" }] }, { quotes: [q], x: 1 }])
			expect(REGISTRY.call("quote", bad, TODAY)).toBeNull();
	});
	test("the posts index doesn't load (the load threw): it can't reach them, no card", async () => {
		const o = await run("quote", { quotes: [{ post: "subhumans", text: "It runs as a Claude Code hooks module" }] }, "not json");
		expect(o.ok).toBe(false);
		expect(o.refused).toBeUndefined();
		expect(o.text).toBe("I can't reach my posts right now.");
		expect(o.widgets).toEqual([]);
	});
});
