import { describe, expect, test } from "bun:test";
import { REGISTRY } from ".";
import { ask } from "../core/ask";
import { checkEvent, type AskEvent } from "../core/events";
import { memoryLoader } from "../core/source";
import { SNAPSHOTS } from "../snapshots";
import { postsIndex, type PostEntry } from "../tools/posts";
import { list, type AnsiContext } from "../widgets";
import { cells, plain } from "../widgets/ansi";
import { unknownNames, ungrounded } from "../ai/shared";
import { DEMO_QUESTION, parseTagQuestion, postsText, tagQuestion } from "./posts";

const TODAY = "2026-12-12";
const CSV = "date,rides,distance,duration\n2026-12-11,125,552.3,218000\n";

const entry = (o: Partial<PostEntry> & Pick<PostEntry, "slug">): PostEntry => ({
	kind: "txt",
	title: o.slug,
	description: "",
	date: "2026-01-01",
	tags: [],
	url: `/${o.kind ?? "txt"}/${o.slug}/`,
	number: `${o.kind ?? "txt"} / 001`,
	headings: [],
	passages: [],
	...o,
});
const FIXTURE: PostEntry[] = [
	entry({ slug: "sutro", kind: "demo", number: "demo / 002", title: "Sutro", description: "Sutro Tower, painted live in WebGL.", date: "2026-09-26", tags: ["webgl"] }),
	entry({ slug: "agents", number: "txt / 002", title: "Asserting on Agent Behavior", description: "A test harness for agents.", date: "2026-02-02", tags: ["ai", "testing", "developer-tools"] }),
	entry({ slug: "dash", number: "txt / 001", title: "No Honey, We Have a Dashboard at Home", description: "Most dashboards are worse versions of what VS Code provides.", date: "2023-05-22", tags: ["vscode", "developer-tools"] }),
	entry({ slug: "trie", kind: "demo", number: "demo / 001", title: "Trie type-ahead", description: "Autocomplete as a trie.", date: "2023-11-04", tags: ["data-structures"] }),
];

/** A loader by name: the ride log, and the posts index (a fixture, or the repo's). */
const loader = (index: PostEntry[] | string = FIXTURE) =>
	memoryLoader((name) => (name === "posts.json" ? (typeof index === "string" ? index : JSON.stringify(index)) : CSV), { live: { spotify: async () => null } });
const ctx = (index?: PostEntry[] | string) => ({ load: loader(index), today: TODAY });

const run = async (input: Record<string, unknown>, index?: PostEntry[] | string) => REGISTRY.run(REGISTRY.call("posts", input, TODAY)!, ctx(index));
const rows = (o: Awaited<ReturnType<typeof run>>) => list.schema.parse(o.widgets[0]!.data);

describe("posts", () => {
	test("a topic: the matches, best first, as a list card linking each post", async () => {
		const o = await run({ query: "dashboards" });
		expect(o.ok).toBe(true);
		expect(o.text).toBe('I\'ve written one thing about dashboards: "No Honey, We Have a Dashboard at Home" (May 22, 2023).');
		const card = rows(o);
		expect(card.title).toBe("writing · dashboards");
		expect(card.items).toEqual([
			{ label: "No Honey, We Have a Dashboard at Home", value: "txt / 001", detail: "May 2023", href: "https://tristantimblin.dev/txt/dash/" },
		]);
	});

	test("what the model reads: the facts it may say, and the note not to say more", async () => {
		const o = await run({ query: "developer tools", limit: 2 });
		const { summary, data } = JSON.parse(o.content);
		expect(summary).toBe(o.text);
		expect(data.note).toMatch(/Say nothing about a post beyond its title, number, date, description and passage/);
		expect(data.note).toMatch(/Don't write a post's url/);
		expect(data).toMatchObject({ kind: "any", sort: "relevance", searched_for: ["developer", "tool"], published: 4 });
		expect(data.posts).toHaveLength(2);
		expect(data.posts[0]).toEqual({
			slug: "agents",
			title: "Asserting on Agent Behavior",
			kind: "txt",
			number: "txt / 002",
			date: "2026-02-02",
			description: "A test harness for agents.",
			tags: ["ai", "testing", "developer-tools"],
		});
		// No url to paste (the card links it), and no prose beyond the one
		// passage the search matched.
		expect(Object.keys(data.posts[0])).not.toContain("url");
		expect(Object.keys(data.posts[0])).not.toContain("passages");
	});

	test("the template names, numbers and dates nothing the facts don't", async () => {
		for (const input of [{ query: "dashboards" }, { query: "developer tools" }, { sort: "newest", limit: 3 }, { kind: "demo", sort: "newest", limit: 1 }, { query: "sourdough" }, { kind: "demo", query: "kubernetes" }]) {
			const o = await run(input);
			expect([input, unknownNames(o.text, o.facts)]).toEqual([input, []]);
			expect([input, ungrounded(o.text, o.facts)]).toEqual([input, []]);
		}
	});

	test("a reply after it may cite a post's title, number, date and link", async () => {
		const o = await run({ query: "dashboards" });
		const reply = 'I wrote "No Honey, We Have a Dashboard at Home" (txt / 001) on May 22, 2023, at tristantimblin.dev/txt/dash/.';
		expect(unknownNames(reply, [...o.facts, o.text])).toEqual([]);
		expect(ungrounded(reply, [...o.facts, o.text])).toEqual([]);
		// A post it didn't return, or a made-up link, isn't.
		expect(unknownNames('I also wrote "Halftone Heroes" at tristantimblin.dev/txt/halftone/.', [...o.facts, o.text])).toEqual(["tristantimblin.dev/txt/halftone/", "Halftone Heroes"]);
	});

	test("nothing matches: an honest empty, the card linking everything instead", async () => {
		const o = await run({ query: "sourdough baking" });
		expect(o.text).toBe("Nothing I've written is about that yet. Everything I have is at tristantimblin.dev/txt.");
		expect(o.text).not.toContain("sourdough");
		expect(rows(o)).toMatchObject({ title: "writing · no matches", items: [{ label: "all my posts and demos", href: "https://tristantimblin.dev/txt/" }] });
		expect(JSON.parse(o.content).data.posts).toEqual([]);
	});

	test("the newest: one, a few, a demo", async () => {
		expect((await run({ sort: "newest", limit: 1, kind: "txt" })).text).toBe('My latest post is "Asserting on Agent Behavior" (February 2, 2026).');
		expect((await run({ sort: "newest", limit: 2 })).text).toBe('My latest posts and demos are "Sutro" (September 26, 2026) and "Asserting on Agent Behavior" (February 2, 2026).');
		const demo = await run({ kind: "demo", sort: "newest", limit: 1 });
		expect(demo.text).toBe('My latest demo is "Sutro" (September 26, 2026).');
		expect(rows(demo)).toMatchObject({ title: "demos · latest", items: [{ label: "Sutro", value: "demo / 002", href: "https://tristantimblin.dev/demo/sutro/" }] });
		expect((await run({ kind: "demo", sort: "newest", limit: 1 }, [FIXTURE[1]!])).text).toBe("I haven't put up any demos yet.");
	});

	test("the template says only the query's words that found something", async () => {
		const o = await run({ query: "dashboards honestly" });
		expect(o.text).toStartWith("I've written one thing about dashboards:");
	});

	test("the query is cleaned and capped; the tool line shows it on one line", async () => {
		const c = REGISTRY.call("posts", { query: "dash\u001b[31mboards\nnow" }, TODAY)!;
		expect(REGISTRY.args(c, TODAY)).toEqual({ query: "dashboards now" });
		expect(REGISTRY.args(REGISTRY.call("posts", { query: "x".repeat(200) }, TODAY)!, TODAY).query).toHaveLength(80);
		expect(REGISTRY.args(REGISTRY.call("posts", {}, TODAY)!, TODAY)).toEqual({});
	});

	test("a strict input: kinds, sorts and limits from closed lists", () => {
		expect(REGISTRY.call("posts", { query: "x", kind: "video" }, TODAY)).toBeNull();
		expect(REGISTRY.call("posts", { query: "x", limit: 9 }, TODAY)).toBeNull();
		expect(REGISTRY.call("posts", { query: "x", extra: 1 }, TODAY)).toBeNull();
		expect(REGISTRY.call("posts", {}, TODAY)!.input).toEqual({ query: "", kind: "any", sort: "relevance", limit: 3 });
	});

	test("an index that won't load: the tool fails, and says so", async () => {
		const o = await run({ query: "x" }, "not json");
		expect([o.ok, o.text, o.widgets]).toEqual([false, "I can't reach my posts right now.", []]);
		expect(postsText(null)).toBe(o.text);
	});
});

describe("free questions and follow-ups", () => {
	const answer = async (q: string) => {
		const ev: AskEvent[] = [];
		for await (const e of ask(q, loader(), { today: TODAY })) ev.push(checkEvent(e));
		return ev;
	};
	/** The follow-ups after a call, as a model's answer would offer them. */
	const after = async (input: Record<string, unknown>) =>
		REGISTRY.followups([await REGISTRY.run(REGISTRY.call("posts", input, TODAY)!, ctx())], TODAY).map((x) => x.label);

	test("the suggestion, the demo and a short topic answer without a model", async () => {
		for (const [q, input] of [
			["what have you written lately?", { query: "", kind: "any", sort: "newest", limit: 3 }],
			[DEMO_QUESTION, { query: "", kind: "demo", sort: "newest", limit: 1 }],
			["what have you written about developer tools?", { query: "developer tools", kind: "any", sort: "relevance", limit: 3 }],
		] as const) {
			expect(REGISTRY.isSuggestion(q, TODAY)).toBe(true);
			const fixed = REGISTRY.suggestion(q, TODAY)!;
			expect("calls" in fixed && fixed.calls[0]!.input).toEqual(input);
		}
		// A long one is the model's.
		expect(REGISTRY.isSuggestion("what have you written about the way your team ships software on fridays?", TODAY)).toBe(false);
		expect(parseTagQuestion(tagQuestion("developer-tools"))).toBe("developer tools");
	});

	test("after a topic: a tag of the top post it didn't ask about, the latest, a demo", async () => {
		const ev = await answer("what have you written about dashboards?");
		expect(ev.find((e) => e.type === "tool")).toMatchObject({ name: "posts", args: { query: "dashboards" } });
		expect(await after({ query: "dashboards" })).toEqual(["what have you written about vscode?", "what have you written lately?", "show me a demo"]);
		// Not the tag it asked about.
		expect(await after({ query: "vscode" })).toEqual(["what have you written about developer tools?", "what have you written lately?", "show me a demo"]);
	});

	test("after a demo: the latest writing, its tag, the lifetime miles", async () => {
		const ev = await answer("show me a demo");
		expect(ev.find((e) => e.type === "widget")).toMatchObject({ kind: "list", data: { title: "demos · latest" } });
		expect(await after({ kind: "demo", sort: "newest", limit: 1 })).toEqual(["what have you written lately?", "what have you written about webgl?", "how far have you biked?"]);
		// After the latest: a tag, then a demo (the latest is what ran).
		expect(await after({ sort: "newest", limit: 3 })).toEqual(["what have you written about webgl?", "show me a demo"]);
	});
});

describe("the card in a terminal", () => {
	const CTXS: AnsiContext[] = [40, 80].map((width) => ({ width, color: "256", unicode: true, osc8: true }));
	test("every row a link, every line within its width", async () => {
		const o = await run({ sort: "newest", limit: 3 });
		const d = rows(o);
		for (const c of CTXS) {
			const lines = list.ansi(d, c);
			for (const l of lines) expect(cells(plain(l))).toBeLessThanOrEqual(c.width);
			// One OSC 8 link per row.
			expect(lines.join("\n").match(/\u001b\]8;;https:\/\/tristantimblin\.dev\/(?:txt|demo)\/[a-z-]+\//g)).toHaveLength(d.items.length);
			expect(lines.map(plain).join("\n")).toMatchSnapshot();
		}
		expect(o.widgets[0]!.text).toBe("writing · latest: Sutro: demo / 002 (Sep 2026), Asserting on Agent Behavior: txt / 002 (Feb 2026), Trie type-ahead: demo / 001 (Nov 2023)");
	});
});

describe("on the repo's index", () => {
	const real = SNAPSHOTS["posts.json"]!;
	const index = postsIndex.parse(real);
	test("a topic finds its post; every link is a page the site builds", async () => {
		const o = await run({ query: "dashboards" }, real);
		expect(rows(o).items[0]!.href).toBe("https://tristantimblin.dev/txt/no-honey-we-have-a-dashboard-at-home/");
		for (const e of index) expect(e.url).toBe(`/${e.kind}/${e.slug}/`);
	});
	test("a topic with no posts: nothing, honestly", async () => {
		const o = await run({ query: "halftone" }, real);
		expect(JSON.parse(o.content).data.posts).toEqual([]);
	});
});
