import { describe, expect, test } from "bun:test";
import { REGISTRY } from ".";
import { ask } from "../core/ask";
import { checkEvent, type AskEvent } from "../core/events";
import { memoryLoader } from "../core/source";
import { SNAPSHOTS } from "../snapshots";
import { postsIndex, type PostEntry } from "../tools/posts";
import { quote, type AnsiContext } from "../widgets";
import { cells, plain } from "../widgets/ansi";
import { misquoted, ungrounded, unknownNames } from "../ai/shared";
import { LATEST_ABOUT } from "./posts";
import { INTRO, readText } from "./read-post";

const TODAY = "2026-12-12";
const REAL = SNAPSHOTS["posts.json"]!;

const ROOM: PostEntry = {
	kind: "txt",
	slug: "room",
	title: "Introducing the Room",
	description: "Teammates' agents, in the loop.",
	date: "2026-10-13",
	tags: ["developer-tools"],
	url: "/txt/room/",
	number: "txt / 002",
	headings: ["How it's built", "Try it"],
	passages: [
		{ text: "Working beside an agent can get lonely. The work moves fast, and a room keeps everyone in it." },
		{ heading: "How it's built", anchor: "how-its-built", text: "It runs as a hooks module and adds a networking layer between sessions. No server: a room lives on the machine that opened it." },
		{ heading: "Try it", anchor: "try-it", text: "Install the plugin from any session.\nYou need Node 22 or later." },
	],
};
const OLDER: PostEntry = { ...ROOM, slug: "desk", title: "The Mega Desk", description: "An 8-foot desk.", date: "2025-04-06", number: "txt / 001", headings: [], passages: [{ text: "Burnt ash, three times over." }], tags: [] };

const loader = (index: PostEntry[] | string = [ROOM, OLDER]) =>
	memoryLoader((name) => (name === "posts.json" ? (typeof index === "string" ? index : JSON.stringify(index)) : ""), { live: { spotify: async () => null } });
const run = async (input: Record<string, unknown>, index?: PostEntry[] | string) => REGISTRY.run(REGISTRY.call("read_post", input, TODAY)!, { load: loader(index), today: TODAY });
const card = (o: Awaited<ReturnType<typeof run>>) => quote.schema.parse(o.widget!.data);

describe("read_post", () => {
	test("a question: the passage that answers it, as the post's words, in a quote card", async () => {
		const o = await run({ post: "room", question: "is it a plugin?" });
		expect(o.ok).toBe(true);
		// The template quotes the one sentence; the card, a sentence or two.
		expect(o.text).toBe('In "Introducing the Room" I wrote: "Install the plugin from any session. …"');
		expect(o.widget!.kind).toBe("quote");
		expect(card(o)).toEqual({
			name: "posts",
			title: "Introducing the Room",
			meta: "txt / 002 · Oct 2026",
			href: "https://tristantimblin.dev/txt/room/",
			items: [{ text: "Install the plugin from any session. You need Node 22 or later.", cite: "Try it", href: "https://tristantimblin.dev/txt/room/#try-it" }],
		});
	});

	test("what the model reads: the post, its passages whole, the outline, and the note", async () => {
		const o = await run({ post: "room", question: "how does it work" });
		const { data } = JSON.parse(o.content);
		expect(data.note).toMatch(/Answer from these passages only/);
		expect(data.note).toMatch(/Don't write the post's url/);
		expect(data.post).toEqual({ slug: "room", title: "Introducing the Room", kind: "txt", number: "txt / 002", date: "2026-10-13", description: "Teammates' agents, in the loop." });
		expect(data.mode).toBe("question");
		expect(data.passages[0]).toEqual({ section: "How it's built", text: ROOM.passages[1]!.text });
		expect(data.sections).toEqual(["How it's built", "Try it"]);
		// No link to paste: the card has them.
		expect(o.content).not.toContain("https://");
	});

	test("what it's about: the opening, from the Intro", async () => {
		const o = await run({ post: "", question: "" });
		expect(o.text).toBe('In "Introducing the Room" I wrote: "Working beside an agent can get lonely. …"');
		expect(card(o).items).toEqual([{ text: ROOM.passages[0]!.text, cite: INTRO, href: "https://tristantimblin.dev/txt/room/" }]);
		expect(JSON.parse(o.content).data.mode).toBe("about");
	});

	test("a question the post doesn't answer: it says so, and quotes the opening", async () => {
		const o = await run({ post: "room", question: "pricing" });
		expect(o.text).toBe(`I don't get into that in "Introducing the Room". It opens: "Working beside an agent can get lonely. …"`);
		expect(JSON.parse(o.content).data.note).toMatch(/doesn't speak to the question/);
	});

	test("no such post: it says so, the card links everything", async () => {
		const o = await run({ post: "sourdough", question: "" });
		expect(o.text).toBe("I couldn't tell which post you mean. Everything I've written is at tristantimblin.dev/txt.");
		expect(o.widget).toMatchObject({ kind: "list", data: { items: [{ href: "https://tristantimblin.dev/txt/" }] } });
		expect(JSON.parse(o.content).data.post).toBeNull();
	});

	test("the template quotes, names and dates nothing the facts don't", async () => {
		for (const input of [
			{ post: "room", question: "is it a plugin" },
			{ post: "room", question: "how does it work" },
			{ post: "", question: "" },
			{ post: "room", question: "pricing" },
			{ post: "nothing like it", question: "" },
		]) {
			const o = await run(input);
			expect([input, unknownNames(o.text, o.facts)]).toEqual([input, []]);
			expect([input, ungrounded(o.text, o.facts)]).toEqual([input, []]);
			expect([input, misquoted(o.text, o.facts)]).toEqual([input, []]);
		}
	});

	test("a strict input: both fields, nothing else; cleaned, capped, shown on one line", () => {
		expect(REGISTRY.call("read_post", { post: "x", question: "y", extra: 1 }, TODAY)).toBeNull();
		expect(REGISTRY.call("read_post", { post: "x" }, TODAY)).toBeNull();
		const c = REGISTRY.call("read_post", { post: "room\n\u001b[31m", question: "is it\na plugin" }, TODAY)!;
		expect(REGISTRY.args(c, TODAY)).toEqual({ post: "room", question: "is it a plugin" });
	});

	test("an index that won't load: the tool fails, and says so", async () => {
		const o = await run({ post: "room", question: "" }, "not json");
		expect([o.ok, o.text, o.widget]).toEqual([false, "I can't reach my posts right now.", null]);
		expect(readText(null)).toBe(o.text);
	});
});

describe("part of the posts topic", () => {
	test("not a topic of its own: the opening, help and the prompt name posts once", () => {
		expect(REGISTRY.topical.map((c) => c.name)).not.toContain("read_post");
		expect(REGISTRY.topics().filter((t) => t === "what he's written")).toHaveLength(1);
		expect(REGISTRY.suggestions.map((s) => s.id)).not.toContain("posts.read_latest");
	});
	test("\"what's your latest post about?\" answers for free, and is offered after the latest post", async () => {
		expect(REGISTRY.isSuggestion(LATEST_ABOUT, TODAY)).toBe(true);
		const fixed = REGISTRY.suggestion(LATEST_ABOUT, TODAY)!;
		expect("calls" in fixed && fixed.calls[0]).toEqual({ name: "read_post", input: { post: "", question: "" } });
		const ev: AskEvent[] = [];
		for await (const e of ask(LATEST_ABOUT, loader(), { today: TODAY })) ev.push(checkEvent(e));
		expect(ev.find((e) => e.type === "widget")).toMatchObject({ kind: "quote", data: { title: "Introducing the Room" } });
		const latest = await REGISTRY.run(REGISTRY.call("posts", { sort: "newest", limit: 1, kind: "txt" }, TODAY)!, { load: loader(), today: TODAY });
		expect(REGISTRY.followups([latest], TODAY).map((f) => f.label)).toContain(LATEST_ABOUT);
		// Not after a topic: the post shown isn't the latest.
		const topic = await REGISTRY.run(REGISTRY.call("posts", { query: "desk" }, TODAY)!, { load: loader(), today: TODAY });
		expect(REGISTRY.followups([topic], TODAY).map((f) => f.label)).not.toContain(LATEST_ABOUT);
	});
	test("after reading: the latest writing, a demo", async () => {
		const o = await run({ post: "room", question: "" });
		expect(REGISTRY.followups([o], TODAY).map((f) => f.label)).toEqual(["what have you written lately?", "show me a demo"]);
	});
});

describe("on the repo's index", () => {
	const index = postsIndex.parse(REAL);
	const sub = index.find((e) => e.slug === "subhumans")!;
	test("is sub-human a plugin: the card quotes the passage that says so, linked to its section", async () => {
		const o = await run({ post: "subhumans", question: "is it a plugin" }, REAL);
		const c = card(o);
		expect(c.title).toBe(sub.title);
		expect(c.items[0]!.text).toContain("Install the plugin from any Claude Code session");
		expect(c.items[0]!.href).toBe("https://tristantimblin.dev/txt/subhumans/#try-it-with-a-friend");
	});
	test("the card in a terminal, at 40 and 80 columns: every line within its width", async () => {
		const o = await run({ post: "sub-human", question: "how does it work" }, REAL);
		const d = card(o);
		expect(d.items[0]!.cite).toBe("How it's built");
		for (const width of [40, 80]) {
			const c: AnsiContext = { width, color: "256", unicode: true, osc8: true };
			const lines = quote.ansi(d, c);
			for (const l of lines) expect(cells(plain(l))).toBeLessThanOrEqual(width);
			expect(lines.map(plain).join("\n")).toMatchSnapshot();
		}
	});
});
