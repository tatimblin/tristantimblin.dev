import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import type { PostEntry } from "@whois/domain/posts";
import { contentsList, passageUrl, postsIndex, postUrl, queryTerms, stem } from "./posts";
import { articleScore, corpus, rankArticles, rankPassages, searchPosts, type SearchArgs } from "./posts-search";
import { articleText, readWriting, writingTerms } from "./posts-writing";
import { forQuote, matchQuote, QUOTE_MAX } from "./posts-quote";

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
	entry({ slug: "desk", title: "The Mega Desk", description: "An 8-foot desk.", date: "2025-04-06", passages: [{ text: "Burnt ash. Burnt ash again." }, { text: "And burnt ash." }] }),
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
	test("mentions in the prose across passages are a match, one lone mention isn't", () => {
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
	date: "2026-03-01",
	headings: ["What's in it", "How it's built", "Try it"],
	passages: [
		{ text: "Working beside an agent can get lonely. The work moves fast, and a room keeps everyone in it." },
		{ heading: "What's in it", anchor: "whats-in-it", text: "Live updates from the work. Each session shares the files it edits and its test runs." },
		{ heading: "How it's built", anchor: "how-its-built", text: "It doesn't add a workflow of its own. It runs as a hooks module and adds a networking layer between sessions." },
		{ heading: "Try it", anchor: "try-it", text: "Install the plugin from any session.\nYou need Node 22 or later." },
		{ heading: "Try it", anchor: "try-it", text: '"Rooms are the future of pairing, for every team we know."', quoted: true, by: "A Friend / Co" },
	],
});

/** THE TRAP. "battery efficiency": a post about it (its title and tags,
 *  and its prose coming back to it across passages) and an off-topic post
 *  (a desk build) with one strong sentence that says "battery efficiency"
 *  more times than any of the on-topic post's do. */
const ON_TOPIC = entry({
	slug: "fleet",
	title: "Battery efficiency across a fleet",
	description: "What a fleet's data says about range.",
	date: "2025-01-01",
	tags: ["battery", "efficiency"],
	headings: ["The data", "What we found"],
	passages: [
		{ text: "We looked at a year of trips across the whole fleet. Range was the question everyone kept asking." },
		{ heading: "The data", anchor: "the-data", text: "Each car reports its battery state every minute, and its efficiency on every drive." },
		{ heading: "The data", anchor: "the-data", text: "Cold mornings cost the battery the most. Short trips were the least efficient." },
		{ heading: "What we found", anchor: "what-we-found", text: "Preconditioning on the charger saved more range than any driving habit did." },
	],
});
const OFF_TOPIC = entry({
	slug: "desk2",
	title: "Building a standing desk",
	description: "An 8-foot hardwood desk for a shared office.",
	date: "2026-01-01",
	tags: ["woodworking", "diy"],
	passages: [
		{ text: "I sanded the tabletop for a week. Burnt ash takes a finish well." },
		{ text: "The legs' controller brags about battery efficiency: battery efficiency in standby, battery efficiency when it moves, battery efficiency everywhere." },
		{ text: "Then I mounted the legs and plugged them in." },
	],
});
const TRAP = [ON_TOPIC, OFF_TOPIC, ROOM, ...FIXTURE];

describe("ranking articles first", () => {
	test("THE TRAP: a lone strong sentence in an off-topic post doesn't outrank the post about it", () => {
		const terms = queryTerms("battery efficiency");
		const c = corpus(TRAP);
		const line = rankPassages(OFF_TOPIC, terms)[0]!;
		// The off-topic sentence is the single best-matching passage…
		expect(line.score).toBeGreaterThan(Math.max(...rankPassages(ON_TOPIC, terms).map((r) => r.score)));
		// …but the article about it wins, by a mile.
		const ranked = rankArticles(TRAP, terms);
		expect(ranked[0]!.entry.slug).toBe("fleet");
		expect(articleScore(ON_TOPIC, terms, c).score).toBeGreaterThan(2 * articleScore(OFF_TOPIC, terms, c).score);
		expect(slugs(searchPosts(TRAP, args({ query: "battery efficiency" })))).toEqual(["fleet"]);
		const r = readWriting(TRAP, { question: "what do you think about battery efficiency?", posts: [] });
		expect(r.articles.map((a) => a.entry.slug)).toEqual(["fleet"]);
	});
	test("ITS MIRROR: the coincidental line is still in the lines, labelled a passing mention", () => {
		const r = readWriting(TRAP, { question: "where did you mention battery efficiency?", posts: [] });
		const line = r.lines.find((l) => l.entry.slug === "desk2");
		expect(line).toBeDefined();
		expect(line!.about).toBe(false);
		expect(line!.sentence).toContain("battery efficiency in standby");
		// It's the best line in the corpus, so it leads the lines.
		expect(r.lines[0]!.entry.slug).toBe("desk2");
	});
	test("a phrase in a tag or title is what a post is about; the same words apart in prose are a coincidence", () => {
		const tagged = entry({ slug: "ml", title: "Why I joined", tags: ["machine-learning"], passages: [{ text: "A platform for the fleet." }] });
		const loose = entry({ slug: "loose", title: "Rooms", passages: [{ text: "One machine opens it." }, { text: "Your agent learns things." }, { text: "Another machine joins." }] });
		expect(rankArticles([tagged, loose], queryTerms("machine learning"))[0]!.entry.slug).toBe("ml");
	});
});

describe("reading writing", () => {
	test("the question's words, less those that only ask about writing; a how-question adds the mechanism's", () => {
		expect(writingTerms("what's it about?")).toEqual([]);
		expect(writingTerms("quote something from it")).toEqual([]);
		expect(writingTerms("what do you think about internal tools?")).toEqual(["internal", "tool"]);
		expect(writingTerms("did you ever mention kafka?")).toEqual(["kafka"]);
		expect(writingTerms("how does it work?")).toEqual(["work", "how", "built", "build", "run", "made", "architecture"]);
	});
	test("passages ranked: a heading's word beats a mention, more of the terms beat one; never a block quote", () => {
		expect(rankPassages(ROOM, ["built"]).map((r) => r.index)).toEqual([2]);
		expect(rankPassages(ROOM, writingTerms("how does it work"))[0]!.index).toBe(2);
		expect(rankPassages(ROOM, ["work", "session"]).map((r) => r.index)).toEqual([1, 0, 2, 3]);
		expect(rankPassages(ROOM, ["pair"])).toEqual([]);
		expect(rankPassages(ROOM, [])).toEqual([]);
	});
	test("named posts are read whatever the search says, best first; unknown slugs are reported", () => {
		const r = readWriting(TRAP, { question: "how does it work", posts: ["room", "nope"] });
		expect([r.chosen, r.articles.map((a) => a.entry.slug), r.unknown]).toEqual(["named", ["room"], ["nope"]]);
		expect(r.articles[0]!.best[0]).toBe(2);
	});
	test("no question and no posts: the newest written post, whole", () => {
		const r = readWriting(TRAP, { question: "", posts: [] });
		expect([r.chosen, r.articles.map((a) => a.entry.slug), r.lines]).toEqual(["newest", ["room"], []]);
	});
	test("nothing about it: no articles and no lines", () => {
		const r = readWriting(TRAP, { question: "sourdough baking", posts: [] });
		expect([r.articles, r.lines]).toEqual([[], []]);
	});
	test("an article's text: its sections, best lines marked, someone else's words labelled", () => {
		const r = readWriting([ROOM], { question: "is it a plugin", posts: ["room"] });
		const text = articleText(r.articles[0]!);
		expect(text).toContain("## Intro\nWorking beside an agent");
		expect(text).toContain("## Try it\n»1 Install the plugin");
		expect(text).toContain('[quoted, by A Friend / Co, not Tristan] "Rooms are the future');
	});
	test("a line inside a returned article isn't repeated in the lines", () => {
		const r = readWriting(TRAP, { question: "battery efficiency", posts: [] });
		expect(r.lines.some((l) => l.entry.slug === "fleet")).toBe(false);
	});
});

describe("the contents list", () => {
	test("one line a post, newest first: slug, number, date, title, its line, its sections", () => {
		const list = contentsList([ROOM, ...FIXTURE]);
		const lines = list.split("\n");
		expect(lines[0]).toBe("- sutro | demo / 001 | 2026-09-26 | Sutro | Sutro Tower, painted live in WebGL.");
		expect(lines).toContain("- room | txt / 001 | 2026-03-01 | Introducing the Room | Teammates' agents, in the loop. | sections: What's in it; How it's built; Try it");
		// Deterministic: the same index, the same bytes, whatever its order.
		expect(contentsList([...FIXTURE, ROOM].reverse())).toBe(list);
	});
});

describe("quoting", () => {
	test("forQuote: curly marks straight, dashes plain, ... as …, spaces collapsed, lowercase", () => {
		expect(forQuote("“It’s  here” — now...")).toBe('"it\'s here" - now…');
	});
	test("a run of the post's words, snapped out to its whole sentences, as written", () => {
		const m = matchQuote(ROOM, "runs as a hooks module and adds a networking layer");
		expect(m).toEqual({ ok: true, passage: ROOM.passages[2], index: 2, text: "It runs as a hooks module and adds a networking layer between sessions." });
		// Curly quotes and odd spacing in the model's copy still match.
		expect(matchQuote(ROOM, "It doesn’t  add a workflow of its own").ok).toBe(true);
	});
	test("across two sentences: both, whole; a paragraph break reads as a space", () => {
		const m = matchQuote(ROOM, "plugin from any session. You need Node 22");
		expect(m.ok && m.text).toBe("Install the plugin from any session. You need Node 22 or later.");
	});
	test("refused: an ellipsis inside, too few words, words not in the post, someone else's words", () => {
		const reason = (q: string, index?: PostEntry[]) => {
			const m = matchQuote(ROOM, q, index);
			return m.ok ? "" : m.reason;
		};
		expect(reason("It runs as a hooks module … between sessions")).toMatch(/no ellipsis/);
		expect(reason("It runs as a hooks module ... between sessions")).toMatch(/no ellipsis/);
		expect(reason("a hooks module")).toMatch(/at least 5 words/);
		expect(reason("It runs as a plugin for every editor")).toMatch(/aren't in "Introducing the Room"/);
		expect(reason("Rooms are the future of pairing")).toMatch(/A Friend \/ Co's words/);
		// Words from another post: said where they're from.
		expect(reason("Cold mornings cost the battery the most", TRAP)).toMatch(/"Battery efficiency across a fleet" \(fleet\)/);
	});
	test("a long sentence keeps just the run, an ellipsis at each cut end", () => {
		const long = `${"word ".repeat(120)}the line that matters here today ${"more ".repeat(60)}end.`;
		const p = entry({ slug: "long", passages: [{ text: long }] });
		const m = matchQuote(p, "the line that matters here today");
		expect(m.ok && m.text).toBe("… the line that matters here today …");
		expect(m.ok && m.text.length).toBeLessThanOrEqual(QUOTE_MAX);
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
		for (const q of ["sourdough bread", "kubernetes", "knitting patterns", "halftone"]) expect([q, searchPosts(index, args({ query: q })).hits]).toEqual([q, []]);
	});
	test("a claude code plugin: sub-human, with the passage that says plugin", () => {
		const hit = searchPosts(index, args({ query: "claude code plugin" })).hits[0]!;
		expect(hit.entry.slug).toBe("subhumans");
		expect(hit.passage?.text).toMatch(/\bplugin\b/);
	});
	const writing = (question: string, posts: string[] = []) => readWriting(index, { question, posts });
	test("internal tools: the dashboard post first", () => {
		expect(writing("what do you think about internal tools?").articles[0]!.entry.slug).toBe("no-honey-we-have-a-dashboard-at-home");
	});
	test("machine learning: the Fisker post, not sub-human's coincidental words", () => {
		const r = writing("machine learning");
		expect(r.articles.map((a) => a.entry.slug)).toEqual(["why-i-joined-fisker"]);
		expect(r.lines.every((l) => l.entry.slug !== "subhumans" || !l.about)).toBe(true);
	});
	test("how does sub-human work: How it's built is its best line", () => {
		const r = writing("how does it work", ["subhumans"]);
		const a = r.articles[0]!;
		expect(a.entry.passages[a.best[0]!]!.heading).toBe("How it's built");
	});
	test("the window control: a line of the dashboard post", () => {
		const r = writing("quote what you said about the window control");
		const a = r.articles[0]!;
		expect(a.entry.slug).toBe("no-honey-we-have-a-dashboard-at-home");
		expect(a.entry.passages[a.best[0]!]!.text).toMatch(/window control/);
	});
	test("every article carries its whole text: the longest post fits", () => {
		for (const e of index.filter((x) => x.passages.length)) {
			const a = writing("", [e.slug]).articles[0]!;
			expect([e.slug, a.partial]).toEqual([e.slug, false]);
		}
	});
	test("Brace Sproul's words: found as his (whose they are), never a line of Tristan's, never Tristan's quote", () => {
		const post = index.find((e) => e.slug === "asserting-on-agent-behavior")!;
		const r = writing("open swe agentic");
		expect(r.lines.filter((l) => /Open SWE/.test(l.passage.text)).map((l) => [l.entry.slug, l.by])).toEqual([["asserting-on-agent-behavior", "Brace Sproul / LangChain"]]);
		expect(r.articles.flatMap((a) => a.best.map((i) => a.entry.passages[i]!)).some((p) => p.quoted)).toBe(false);
		const m = matchQuote(post, "I typically make everything in Open SWE agentic");
		expect(m.ok ? "" : m.reason).toMatch(/Brace Sproul \/ LangChain's words/);
	});
});
