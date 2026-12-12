import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { postsIndex, postUrl, queryTerms, searchPosts, stem, type PostEntry, type SearchArgs } from "./posts";

const entry = (o: Partial<PostEntry> & Pick<PostEntry, "slug">): PostEntry => ({
	kind: "txt",
	title: o.slug,
	description: "",
	date: "2026-01-01",
	tags: [],
	url: `/${o.kind ?? "txt"}/${o.slug}/`,
	number: `${o.kind ?? "txt"} / 001`,
	headings: [],
	excerpt: "",
	...o,
});

const FIXTURE: PostEntry[] = [
	entry({ slug: "dash", title: "We Have a Dashboard at Home", description: "Dashboards are worse than VS Code.", date: "2023-05-22", tags: ["vscode", "internal-tools"] }),
	entry({ slug: "agents", title: "Asserting on Agent Behavior", description: "A test harness for agents.", date: "2026-02-02", tags: ["ai", "testing"], headings: ["Where it breaks down"], excerpt: "I built a dashboard once. Agents are black boxes." }),
	entry({ slug: "desk", title: "The Mega Desk", description: "An 8-foot desk.", date: "2025-04-06", excerpt: "Burnt ash. Burnt ash again. And burnt ash." }),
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
});
