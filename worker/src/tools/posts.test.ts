import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { findPost, passageUrl, postsIndex, postUrl, QUOTE_MAX, queryTerms, rankPassages, readPost, readTerms, searchPosts, stem, trimQuote, type PostEntry, type SearchArgs } from "./posts";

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
	entry({ slug: "dash", title: "We Have a Dashboard at Home", description: "Dashboards are worse than VS Code.", date: "2023-05-22", tags: ["vscode", "internal-tools"] }),
	entry({ slug: "agents", title: "Asserting on Agent Behavior", description: "A test harness for agents.", date: "2026-02-02", tags: ["ai", "testing"], headings: ["Where it breaks down"], passages: [{ heading: "Where it breaks down", anchor: "where-it-breaks-down", text: "I built a dashboard once. Agents are black boxes." }] }),
	entry({ slug: "desk", title: "The Mega Desk", description: "An 8-foot desk.", date: "2025-04-06", passages: [{ text: "Burnt ash. Burnt ash again. And burnt ash." }] }),
	entry({ slug: "trie", kind: "demo", title: "Trie type-ahead", description: "Autocomplete as a trie.", date: "2023-11-04", tags: ["data-structures"] }),
	entry({ slug: "sutro", kind: "demo", title: "Sutro", description: "Sutro Tower, painted live in WebGL.", date: "2026-09-26", tags: ["webgl"] }),
];

const args = (o: Partial<SearchArgs>): SearchArgs => ({ query: "", kind: "any", sort: "relevance", limit: 3, ...o });
const slugs = (r: ReturnType<typeof searchPosts>) => r.hits.map((h) => h.entry.slug);

describe("terms", () => {
	test("plurals and common endings fold together", () => {
		expect(stem("dashboards")).toBe(stem("dashboard"));
		expect(stem("testing")).toBe(stem("tests"));
		expect(stem("stories")).toBe(stem("story"));
		expect(stem("running")).toBe(stem("run"));
	});
	test("the question's words about posts aren't searched for", () => {
		expect(queryTerms("What have you written about dashboards?")).toEqual(["dashboard"]);
		expect(queryTerms("your latest blog post")).toEqual([]);
		expect(queryTerms("show me a demo")).toEqual([]);
	});
});

describe("searchPosts", () => {
	test("title beats a passing mention in the prose", () => {
		const r = searchPosts(FIXTURE, args({ query: "dashboards" }));
		expect(slugs(r)).toEqual(["dash"]);
		expect(r.hits[0]!.matched).toEqual(["title", "description"]);
		expect(r.hits[0]!.snippet).toBe("Dashboards are worse than VS Code.");
	});
	test("a tag or a heading finds a post", () => {
		expect(slugs(searchPosts(FIXTURE, args({ query: "testing" })))).toEqual(["agents"]);
		expect(slugs(searchPosts(FIXTURE, args({ query: "breaks" })))).toEqual(["agents"]);
	});
	test("three mentions in the prose are a match, one isn't", () => {
		expect(slugs(searchPosts(FIXTURE, args({ query: "burnt ash" })))).toEqual(["desk"]);
		expect(slugs(searchPosts(FIXTURE, args({ query: "boxes" })))).toEqual([]);
	});
	test("nothing that matches: an honest empty, never the nearest miss", () => {
		const r = searchPosts(FIXTURE, args({ query: "sourdough baking" }));
		expect(r.hits).toEqual([]);
		expect(r.total).toBe(5);
	});
	test("a multi-word query needs half its words", () => {
		expect(slugs(searchPosts(FIXTURE, args({ query: "agent testing harness" })))).toEqual(["agents"]);
		expect(slugs(searchPosts(FIXTURE, args({ query: "agent sourdough bread pizza" })))).toEqual([]);
	});
	test("no terms: the newest of the kind", () => {
		const r = searchPosts(FIXTURE, args({ query: "latest post" }));
		expect([r.sort, slugs(r)]).toEqual(["newest", ["sutro", "agents", "desk"]]);
		expect(slugs(searchPosts(FIXTURE, args({ kind: "txt", limit: 1 })))).toEqual(["agents"]);
		expect(slugs(searchPosts(FIXTURE, args({ kind: "demo", limit: 5 })))).toEqual(["sutro", "trie"]);
	});
	test("a demo word narrows any to demos", () => {
		const r = searchPosts(FIXTURE, args({ query: "a demo" }));
		expect([r.kind, slugs(r)]).toEqual(["demo", ["sutro", "trie"]]);
		expect(slugs(searchPosts(FIXTURE, args({ query: "webgl demos" })))).toEqual(["sutro"]);
	});
	test("kind filters; sort newest orders matches by date; limit caps at 5", () => {
		expect(slugs(searchPosts(FIXTURE, args({ query: "trie", kind: "txt" })))).toEqual([]);
		const many = Array.from({ length: 8 }, (_, i) => entry({ slug: `p${i}`, title: "Halftone", date: `2026-0${i + 1}-01` }));
		expect(slugs(searchPosts(many, args({ query: "halftone", sort: "newest", limit: 9 })))).toEqual(["p7", "p6", "p5", "p4", "p3"]);
		// Equal scores: newest first.
		expect(slugs(searchPosts(many, args({ query: "halftone", limit: 2 })))).toEqual(["p7", "p6"]);
	});
	test("an absolute link on the production site", () => {
		expect(postUrl(FIXTURE[0]!)).toBe("https://tristantimblin.dev/txt/dash/");
		expect(passageUrl(FIXTURE[1]!, FIXTURE[1]!.passages[0]!)).toBe("https://tristantimblin.dev/txt/agents/#where-it-breaks-down");
		expect(passageUrl(FIXTURE[2]!, FIXTURE[2]!.passages[0]!)).toBe("https://tristantimblin.dev/txt/desk/");
	});
	test("a hit carries the passage the terms are in most", () => {
		expect(searchPosts(FIXTURE, args({ query: "burnt ash" })).hits[0]!.passage).toEqual(FIXTURE[2]!.passages[0]);
		expect(searchPosts(FIXTURE, args({ query: "" })).hits[0]!.passage).toBeUndefined();
	});
});

/** A post with sections, for reading. */
const ROOM = entry({
	slug: "room",
	title: "Introducing the Room",
	description: "Teammates' agents, in the loop.",
	headings: ["What's in it", "How it's built", "Try it"],
	passages: [
		{ text: "Working beside an agent can get lonely. The work moves fast, and a room keeps everyone in it." },
		{ heading: "What's in it", anchor: "whats-in-it", text: "Live updates from the work. Each session shares the files it edits and its test runs." },
		{ heading: "How it's built", anchor: "how-its-built", text: "It doesn't add a workflow of its own. It runs as a hooks module and adds a networking layer between sessions." },
		{ heading: "Try it", anchor: "try-it", text: "Install the plugin from any session.\nYou need Node 22 or later." },
	],
});

describe("reading a post", () => {
	test("the question's words, less what only asks about it and the title's own", () => {
		expect(readTerms("what's it about?", ROOM)).toEqual([]);
		expect(readTerms("quote something from it", ROOM)).toEqual([]);
		expect(readTerms("is the room a plugin?", ROOM)).toEqual(["plugin"]);
		// "how does it work": the mechanism's words too.
		expect(readTerms("how does it work?", ROOM)).toEqual(["work", "how", "built", "build", "run", "made", "architecture"]);
		expect(readTerms("what's in the box", ROOM)).toEqual(["box"]);
	});
	test("passages ranked: a heading's word beats a mention, more of the terms beat one", () => {
		expect(rankPassages(ROOM, ["built"]).map((r) => r.index)).toEqual([2]);
		expect(rankPassages(ROOM, readTerms("how does it work", ROOM))[0]!.index).toBe(2);
		expect(rankPassages(ROOM, ["work", "session"]).map((r) => r.index)).toEqual([1, 0, 2, 3]);
		expect(rankPassages(ROOM, [])).toEqual([]);
	});
	test("a question: the passages that answer it, best first", () => {
		const r = readPost([ROOM], { post: "room", question: "is it a plugin" });
		expect([r.mode, r.passages.map((q) => q.passage.anchor)]).toEqual(["question", ["try-it"]]);
		expect(r.passages[0]!.quote).toBe("Install the plugin from any session. You need Node 22 or later.");
		expect(r.outline).toEqual(ROOM.headings);
	});
	test("what it's about: the opening; a question it has no passage for: the opening, unmatched", () => {
		expect(readPost([ROOM], { post: "room", question: "" })).toMatchObject({ mode: "about", passages: [{ passage: ROOM.passages[0] }] });
		expect(readPost([ROOM], { post: "room", question: "does it run on windows" }).mode).toBe("question");
		expect(readPost([ROOM], { post: "room", question: "pricing" })).toMatchObject({ mode: "unmatched", passages: [{ passage: ROOM.passages[0] }] });
	});
	test("which post: a slug, a slug as words, a search, or the newest post for none", () => {
		const all = [ROOM, ...FIXTURE];
		expect(findPost(all, "agents")?.slug).toBe("agents");
		expect(findPost(all, "Room")?.slug).toBe("room");
		expect(findPost(all, "the dashboard one")?.slug).toBe("dash");
		expect(findPost(all, "")?.slug).toBe("agents");
		expect(findPost(all, "your latest demo")?.slug).toBe("sutro");
		expect(findPost(all, "sourdough")).toBeNull();
		expect(readPost(all, { post: "sourdough", question: "" }).entry).toBeNull();
	});
	test("a demo with no prose reads as its description", () => {
		const sutro = "Sutro Tower, painted live in WebGL.";
		expect(readPost(FIXTURE, { post: "sutro", question: "" }).passages).toEqual([{ passage: { text: sutro }, quote: sutro, sentence: sutro }]);
	});
	test("a quote: a sentence or two around the best match, an ellipsis where cut", () => {
		const s = (i: number, w = "word") => `Sentence ${i} has ${`${w} `.repeat(14).trim()}.`;
		const text = [s(0), s(1), s(2, "plugin"), s(3), s(4)].join(" ");
		const q = trimQuote(text, ["plugin"]);
		expect(q).toBe(`… ${s(2, "plugin")} ${s(3)} …`);
		expect(q.length).toBeLessThanOrEqual(QUOTE_MAX + 4);
		expect(trimQuote(text, [])).toBe(`${s(0)} ${s(1)} …`);
		expect(trimQuote("Short.\nAnd whole.", [])).toBe("Short. And whole.");
		const long = `${"a ".repeat(200)}end.`;
		expect(trimQuote(long, []).endsWith(" …")).toBe(true);
	});
});

describe("on the repo's index", () => {
	const index = postsIndex.parse(readFileSync(new URL("../../../src/data/posts.json", import.meta.url), "utf8"));
	const top = (query: string, kind: SearchArgs["kind"] = "any") => searchPosts(index, args({ query, kind })).hits[0]?.entry.slug;
	test("parses", () => expect(index.length).toBeGreaterThan(5));
	test("topics find their posts", () => {
		expect(top("dashboards")).toBe("no-honey-we-have-a-dashboard-at-home");
		expect(top("testing agents")).toBe("asserting-on-agent-behavior");
		expect(top("standing desk")).toBe("mega-desk");
		expect(top("hair care")).toBe("tahoe-mountain-hair");
		expect(top("autocomplete")).toBe("trie-autocomplete");
		expect(top("webgl", "demo")).toBe("sutro");
	});
	test("a topic with no posts finds nothing", () => {
		for (const q of ["sourdough bread", "kubernetes", "marathon training", "halftone"]) expect([q, searchPosts(index, args({ query: q })).hits]).toEqual([q, []]);
	});
	test("a claude code plugin: sub-human, with the passage that says plugin", () => {
		const hit = searchPosts(index, args({ query: "claude code plugin" })).hits[0]!;
		expect(hit.entry.slug).toBe("subhumans");
		expect(hit.passage?.text).toMatch(/\bplugin\b/);
	});
	const read = (post: string, question: string) => readPost(index, { post, question });
	test("is sub-human a plugin: the passage that says so", () => {
		const r = read("subhumans", "is it a plugin");
		expect(r.passages[0]!.passage.text).toContain("Install the plugin from any Claude Code session");
		expect(r.passages[0]!.passage.anchor).toBe("try-it-with-a-friend");
	});
	test("how does sub-human work: the mechanism, How it's built", () => {
		for (const q of ["how does it work", "how does sub-human work?", "how is it built"]) {
			const r = read("sub-human", q);
			expect([q, r.entry?.slug, r.passages[0]!.passage.heading]).toEqual([q, "subhumans", "How it's built"]);
			expect(r.passages[0]!.passage.text).toContain("hooks module");
		}
	});
	test("what's it about: the opening and the outline", () => {
		const r = read("subhumans", "what's it about?");
		expect(r.mode).toBe("about");
		expect(r.passages.map((q) => q.passage)).toEqual([index.find((e) => e.slug === "subhumans")!.passages[0]!]);
		expect(r.outline).toContain("How it's built");
	});
	test("the dashboard post, by a word of it", () => {
		expect(read("dashboard", "").entry?.slug).toBe("no-honey-we-have-a-dashboard-at-home");
	});
});
