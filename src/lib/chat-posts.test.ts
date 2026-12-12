import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildPostsIndex, PASSAGE_MAX, PASSAGE_MIN, passagesOf, plainText, POST_PROSE_MAX, readContent, sentencesOf, serialize, type Block, type RawEntry } from "./chat-posts";
import { PostEntry } from "../../worker/src/tools/posts";

const root = fileURLToPath(new URL("../../", import.meta.url));

const raw = (o: Partial<RawEntry> & { data?: Record<string, unknown> }): RawEntry => ({
	kind: "txt",
	slug: "a",
	body: "",
	...o,
	data: { title: "A", date: new Date("2026-01-01"), tags: [], excerpt: "An excerpt.", ...o.data },
});

describe("plainText", () => {
	test("headings and prose, with MDX, code, components, images and markup gone", () => {
		const body = [
			'import FleetDemo from "../../components/FleetDemo.astro";',
			"export const x = 1;",
			"",
			"First **bold** and *em* with a [link](https://x.dev) and `code`.",
			"Same paragraph, <span>tagged</span>.",
			"",
			"## The *workbench*",
			"",
			"```yaml",
			"secret: in a fence",
			"```",
			"",
			"<Sequence",
			'  caption="hidden caption"',
			'  steps={[{ text: "hidden step" }]}',
			"/>",
			"",
			"![alt text](./images/a.webp \"a title\")",
			"",
			"| a | table |",
			"",
			"> A quote",
			"- a list item",
			"<!-- a comment -->",
			"<FleetDemo />",
		].join("\n");
		const { headings, blocks } = plainText(body);
		expect(headings).toEqual([{ text: "The workbench", anchor: "the-workbench" }]);
		expect(blocks).toEqual([
			{ text: "First bold and em with a link and code. Same paragraph, tagged ." },
			{ heading: headings[0], text: "A quote" },
			{ heading: headings[0], text: "a list item" },
		]);
		const all = blocks.map((b) => b.text).join(" ");
		for (const gone of ["import", "secret", "hidden", "alt text", "table", "comment", "FleetDemo", "https://"]) expect(all).not.toContain(gone);
	});
});

describe("headings' anchors", () => {
	test("as the site slugs them: github-slugger, one per post, a repeat numbered", () => {
		const { headings } = plainText(["## What's in the room", "## How it's `built`", "### Daily", "## Daily", "## Node 22.18+ & *Bun*"].join("\n\n"));
		expect(headings.map((h) => h.anchor)).toEqual(["whats-in-the-room", "how-its-built", "daily", "daily-1", "node-2218--bun"]);
	});
});

describe("passagesOf", () => {
	const sentence = (n: number, words = 12) => `Sentence ${n} ${"word ".repeat(words).trim()}.`;
	const H = { text: "A section", anchor: "a-section" };
	const blocks = (...texts: string[]): Block[] => texts.map((text) => ({ text }));

	test("short paragraphs join until PASSAGE_MIN, a line apart; a long one stands alone", () => {
		const out = passagesOf(blocks("One.", "Two.", "x ".repeat(150).trim() + ".", "y ".repeat(120).trim() + "."));
		expect(out[0]!.text.startsWith("One.\nTwo.\nx x")).toBe(true);
		expect(out.at(-1)!.text.startsWith("y y")).toBe(true);
		for (const p of out) expect(p.text.length).toBeLessThanOrEqual(PASSAGE_MAX);
	});
	test("a paragraph past PASSAGE_MAX is cut between sentences, never inside one", () => {
		const para = Array.from({ length: 20 }, (_, i) => sentence(i)).join(" ");
		const out = passagesOf(blocks(para));
		expect(out.length).toBeGreaterThan(1);
		for (const p of out) {
			expect(p.text.length).toBeLessThanOrEqual(PASSAGE_MAX);
			expect(p.text).toMatch(/^Sentence \d+ .*\.$/s);
		}
		expect(out.map((p) => p.text).join(" ")).toBe(para);
	});
	test("never across a heading; each carries its section's heading and anchor", () => {
		const out = passagesOf([{ text: "Intro words." }, { heading: H, text: "Section words." }]);
		expect(out).toEqual([{ text: "Intro words." }, { heading: "A section", anchor: "a-section", text: "Section words." }]);
	});
	test("a short tail joins the passage before it in its section", () => {
		const long = "z ".repeat(150).trim() + ".";
		const out = passagesOf([{ heading: H, text: long }, { heading: H, text: "A tail." }]);
		expect(out).toEqual([{ heading: "A section", anchor: "a-section", text: `${long}\nA tail.` }]);
	});
	test("capped at POST_PROSE_MAX: whole passages, in order", () => {
		const many = Array.from({ length: 60 }, (_, i) => `${sentence(i, 60)}`);
		const out = passagesOf(blocks(...many));
		const total = out.reduce((n, p) => n + p.text.length, 0);
		expect(total).toBeLessThanOrEqual(POST_PROSE_MAX);
		expect(out[0]!.text.startsWith("Sentence 0 ")).toBe(true);
	});
	test("sentences end at . ! ? … before a capital, not inside a number or a version", () => {
		expect(sentencesOf("It costs $1.50 now. Node 22.18+ works! Really? Yes… And e.g. this.")).toEqual(["It costs $1.50 now.", "Node 22.18+ works!", "Really?", "Yes…", "And e.g. this."]);
	});
});

describe("buildPostsIndex", () => {
	const index = buildPostsIndex([
		raw({ slug: "old", data: { title: "Old", date: "2024-01-01" } }),
		raw({ slug: "hidden", data: { title: "Hidden draft", date: "2025-01-01", draft: true } }),
		raw({ slug: "new", data: { title: "New", date: new Date("2026-02-02"), tags: ["ai"], category: "programming", hero: { src: "x" } } }),
		raw({ kind: "demo", slug: "game", data: { title: "Game", date: "2023-03-03", description: "A game.", embed: "x", notes: "secret notes" } }),
	]);
	test("drafts never appear", () => {
		expect(index.map((e) => e.slug)).toEqual(["new", "old", "game"]);
		expect(JSON.stringify(index)).not.toContain("Hidden");
	});
	test("each kind numbered on its own, the oldest 001; site-relative urls", () => {
		expect(index.map((e) => [e.number, e.url])).toEqual([
			["txt / 002", "/txt/new/"],
			["txt / 001", "/txt/old/"],
			["demo / 001", "/demo/game/"],
		]);
	});
	test("only the index's fields: no other frontmatter", () => {
		for (const e of index) expect(Object.keys(e).sort()).toEqual(Object.keys(PostEntry.shape).sort());
		expect(JSON.stringify(index)).not.toMatch(/secret notes|programming|hero/);
		expect(index[2]!.description).toBe("A game.");
		expect(index[0]!.date).toBe("2026-02-02");
	});
});

describe("the repo's index (src/data/posts.json)", () => {
	const built = buildPostsIndex(readContent(root));
	test("is up to date with src/content: run `bun run chat:posts` and commit it", () => {
		expect(readFileSync(`${root}src/data/posts.json`, "utf8")).toBe(serialize(built));
	});
	test("has every published post and demo, no drafts, small enough to bundle", () => {
		const all = readContent(root);
		const drafts = all.filter((r) => r.data.draft === true).map((r) => r.slug);
		expect(built.length).toBe(all.length - drafts.length);
		for (const d of drafts) expect(built.some((e) => e.slug === d)).toBe(false);
		expect(built.some((e) => e.kind === "txt") && built.some((e) => e.kind === "demo")).toBe(true);
		for (const e of built) expect(e.passages.reduce((n, p) => n + p.text.length, 0)).toBeLessThanOrEqual(POST_PROSE_MAX);
		expect(serialize(built).length).toBeLessThan(64 * 1024);
	});
	test("no MDX left in any passage", () => {
		for (const e of built) for (const p of e.passages) expect([e.slug, /^import |<[A-Z]|```|\]\(|\{\[/m.test(p.text)]).toEqual([e.slug, false]);
	});
	test("passages are whole sentences, paragraph-sized where the prose allows", () => {
		for (const e of built)
			for (const p of e.passages) {
				// Ends where a sentence, a list item or a lead-in does.
				expect([e.slug, p.text.slice(-40), /[.!?…:"”’)]$|\w$/.test(p.text)]).toEqual([e.slug, p.text.slice(-40), true]);
				// A new passage starts a sentence (or an item).
				expect([e.slug, p.text.slice(0, 30), /^[\p{Lu}\p{N}"“(/]|^[a-z][\w-]*\b/u.test(p.text)]).toEqual([e.slug, p.text.slice(0, 30), true]);
				// Over PASSAGE_MAX only as one sentence too long to cut.
				if (p.text.length > PASSAGE_MAX) expect(sentencesOf(p.text)).toHaveLength(1);
			}
		// Most passages are at least PASSAGE_MIN: only a section's lone short paragraph isn't.
		const all = built.flatMap((e) => e.passages);
		expect(all.filter((p) => p.text.length >= PASSAGE_MIN).length / all.length).toBeGreaterThan(0.8);
	});
	test("each passage's section is one of the post's headings, with its anchor", () => {
		for (const e of built) for (const p of e.passages) if (p.heading) expect(e.headings).toContain(p.heading);
		const sub = built.find((e) => e.slug === "subhumans");
		expect(sub?.passages.find((p) => /hooks module/.test(p.text))).toMatchObject({ heading: "How it's built", anchor: "how-its-built" });
	});
});
