import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildPostsIndex, excerptOf, plainText, readContent, serialize, type RawEntry } from "./chat-posts";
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
		const { headings, prose } = plainText(body);
		expect(headings).toEqual(["The workbench"]);
		expect(prose).toEqual(["First bold and em with a link and code. Same paragraph, tagged .", "A quote a list item"]);
		const all = prose.join(" ");
		for (const gone of ["import", "secret", "hidden", "alt text", "table", "comment", "FleetDemo", "https://"]) expect(all).not.toContain(gone);
	});
});

describe("excerptOf", () => {
	test("whole paragraphs while they fit, then the next cut at a word", () => {
		const p = ["one two three.", "four five six seven eight nine ten ".repeat(10).trim()];
		expect(excerptOf(p, 1000)).toBe(p.join("\n"));
		const cut = excerptOf(p, 120);
		expect(cut.length).toBeLessThanOrEqual(120);
		expect(cut.startsWith("one two three.\nfour")).toBe(true);
		expect(cut.endsWith("…")).toBe(true);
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
	test("has every published post and demo, no drafts, small", () => {
		const all = readContent(root);
		const drafts = all.filter((r) => r.data.draft === true).map((r) => r.slug);
		expect(built.length).toBe(all.length - drafts.length);
		for (const d of drafts) expect(built.some((e) => e.slug === d)).toBe(false);
		expect(built.some((e) => e.kind === "txt") && built.some((e) => e.kind === "demo")).toBe(true);
		for (const e of built) expect(e.excerpt.length).toBeLessThanOrEqual(1500);
		expect(serialize(built).length).toBeLessThan(64 * 1024);
	});
	test("no MDX left in any excerpt", () => {
		for (const e of built) expect([e.slug, /^import |<[A-Z]|```|\]\(|\{\[/m.test(e.excerpt)]).toEqual([e.slug, false]);
	});
});
