/**
 * The chat's index of the site's posts and demos (src/data/posts.json): what
 * the /ask Worker's `posts` capability searches (worker/src/sources/posts.ts).
 *
 * Written from src/content by `bun run chat:posts` (this file, run),
 * which `build` runs first, and committed: the site publishes it at
 * /chat-data/posts.json, which the Worker reads. src/lib/chat-posts.test.ts fails when the
 * committed copy is behind the content, and the published route
 * (src/pages/chat-data/posts.json.ts) fails the build when its titles,
 * dates, numbers or urls disagree with the site's own collections.
 *
 * Per entry: kind, slug, title, the one-line description, date, tags, the
 * site-relative url, the number the site prints (`txt / 007`, `demo / 001`),
 * the section headings, and the whole prose as plain text (MDX imports,
 * components, code, images, tables, markup and struck-out words stripped)
 * in passages of a paragraph or so, each with its section's heading and the
 * heading's id on the page, so the chat can quote one and link to it
 * (url#anchor). A block quote (`>`) is someone else's words: its passages
 * are marked `quoted`, with their attribution (`by`), and never join the
 * author's own, so the chat never puts them in Tristan's mouth.
 * Drafts never appear, and nothing else from the frontmatter does. An
 * unlisted post (the about-me post) is in, marked `unlisted`, with no
 * number: the chat reads it and never lists it.
 *
 * Pure but for `readContent`, which reads the two folders with Astro's own
 * frontmatter parser; no astro:content, so a script and a test can run it.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseFrontmatter } from "@astrojs/markdown-remark";
import GithubSlugger from "github-slugger";
import type { Nodes } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { mdxFromMarkdown } from "mdast-util-mdx";
import { gfm } from "micromark-extension-gfm";
import { mdxjs } from "micromark-extension-mdxjs";
import { PostsIndex, type Passage, type PostEntry, type PostKind } from "@whois/domain/posts";
import { demoHref, padNo, postHref, postPlaces } from "./blog";

/** One content file, as read. */
export interface RawEntry {
	kind: PostKind;
	/** The file name without its extension: the collection's id. */
	slug: string;
	data: Record<string, unknown>;
	body: string;
}

/** A frontmatter date (a Date from YAML, or a string) as "YYYY-MM-DD". */
function isoDay(v: unknown, where: string): string {
	const d = v instanceof Date ? v : typeof v === "string" ? new Date(v) : null;
	if (!d || Number.isNaN(d.getTime())) throw new Error(`${where}: no date`);
	return d.toISOString().slice(0, 10);
}

/** Inline markdown as plain text: links and emphasis to their words, code
 *  spans to their text, inline components to their words, and images,
 *  expressions and struck-out words (`~~…~~`) dropped whole: the author
 *  crossed them out, so they aren't his to quote (the tray's highlight skips
 *  the page's <del> the same way). */
export function inline(node: Nodes): string {
	return phrasing(node).replace(/\s+/g, " ").trim();
}

function phrasing(node: Nodes): string {
	switch (node.type) {
		case "text":
		case "inlineCode":
			return node.value;
		case "break":
			return " ";
		case "delete":
		case "image":
		case "imageReference":
		case "footnoteReference":
		case "mdxTextExpression":
		case "html":
			return " ";
		default:
			return "children" in node ? node.children.map((c) => phrasing(c as Nodes)).join("") : "";
	}
}

/** A section heading as the site renders it: its text, and the id the
 *  site's MDX pipeline gives it (Astro's rehypeHeadingIds: github-slugger
 *  over the heading's text, one slugger per post, so a repeated heading
 *  gets "-1"), which a quote links to as url#anchor. */
export interface Heading {
	text: string;
	anchor: string;
}

/** One block of prose, in order: a paragraph, or one item of a list, with
 *  the heading it sits under (none before the first). A paragraph of a
 *  block quote is `quoted`, with the quote's attribution when it has one
 *  (`> — Brace Sproul / LangChain`). */
export interface Block {
	heading?: Heading;
	text: string;
	quoted?: true;
	by?: string;
}

/** Prose-free nodes: MDX `import`/`export`, components (with whatever
 *  they hold), expressions, fenced code, tables, rules and HTML. */
const SKIP = new Set(["mdxjsEsm", "mdxJsxFlowElement", "mdxFlowExpression", "code", "table", "thematicBreak", "html", "definition", "footnoteDefinition"]);

/** A block quote's attribution: a paragraph of `— Name`. */
const BY = /^(?:—|–|--?)\s*(?=\S)/;

/** A post's body as its headings and its prose, plain text, in order,
 *  from the MDX parse (remark-mdx and GFM, as the site's pipeline reads
 *  it). A paragraph, or a list item's paragraph, is one block; everything
 *  in SKIP, and images, are dropped. Inline code keeps its words. */
export function plainText(body: string): { headings: Heading[]; blocks: Block[] } {
	const headings: Heading[] = [];
	const blocks: Block[] = [];
	const slugger = new GithubSlugger();
	const tree = fromMarkdown(body.replace(/<!--[\s\S]*?-->/g, ""), {
		extensions: [mdxjs(), gfm()],
		mdastExtensions: [mdxFromMarkdown(), gfmFromMarkdown()],
	});
	const walk = (node: Nodes, quoted: boolean) => {
		if (SKIP.has(node.type)) return;
		if (node.type === "heading") {
			const text = inline(node);
			// The slugger sees every heading, as the site's does, so a repeat
			// numbers the same way.
			if (text) headings.push({ text, anchor: slugger.slug(text) });
			return;
		}
		if (node.type === "paragraph") {
			const text = inline(node);
			const heading = headings.at(-1);
			if (text) blocks.push({ ...(heading ? { heading } : {}), text, ...(quoted ? { quoted: true as const } : {}) });
			return;
		}
		if (node.type === "blockquote") {
			// Someone else's words, in blocks of their own; a last paragraph of
			// `— Name` is their attribution.
			const from = blocks.length;
			for (const c of node.children) walk(c, true);
			const last = blocks.at(-1);
			if (blocks.length > from + 1 && last && BY.test(last.text)) {
				blocks.pop();
				const by = last.text.replace(BY, "");
				for (const b of blocks.slice(from)) b.by = by;
			}
			return;
		}
		if ("children" in node) for (const c of node.children) walk(c as Nodes, quoted);
	};
	walk(tree, false);
	return { headings, blocks };
}

/** A sentence's end: after . ! ? or …, and any closing quote or bracket,
 *  before a space and a capital, a digit, a quote or a bracket. */
const SENTENCE_END = /(?<=[.!?…]["”’)]?)\s+(?=[A-Z0-9"“‘(\[])/;

/** A text's sentences, as written. */
export const sentencesOf = (text: string): string[] =>
	text
		.split(SENTENCE_END)
		.map((s) => s.trim())
		.filter(Boolean);

/** A passage's least and most characters: a short paragraph joins the next
 *  until it has PASSAGE_MIN; a long one is cut between sentences to keep
 *  under PASSAGE_MAX (a single longer sentence stays whole). Every word of
 *  a post's prose is kept, so any line of it can be quoted: no cap (the
 *  longest post is about 7 KB; the whole index about 35 KB). */
export const PASSAGE_MIN = 200;
export const PASSAGE_MAX = 700;

/** A block too long for one passage, cut between sentences. */
function pieces(text: string): string[] {
	if (text.length <= PASSAGE_MAX) return [text];
	const out: string[] = [];
	let cur = "";
	for (const s of sentencesOf(text)) {
		if (cur && cur.length + 1 + s.length > PASSAGE_MAX) {
			out.push(cur);
			cur = s;
		} else cur = cur ? `${cur} ${s}` : s;
	}
	if (cur) out.push(cur);
	return out;
}

/** The prose as passages: paragraph-sized (PASSAGE_MIN to PASSAGE_MAX
 *  characters where the prose allows), never cut mid-sentence, never across
 *  a heading, and never mixing a block quote's words with the author's;
 *  the paragraphs one joins are a line apart. Each carries its section's
 *  heading and anchor, and a quote's passages `quoted` and `by`. */
export function passagesOf(blocks: Block[]): Passage[] {
	const out: Passage[] = [];
	type Cur = { heading?: Heading; text: string; quoted?: true; by?: string };
	let cur: Cur | null = null;
	const close = () => {
		if (!cur) return;
		const prev = out.at(-1);
		// A short tail joins the passage before it, in the same section and of
		// the same voice, when there's room.
		if (
			cur.text.length < PASSAGE_MIN &&
			prev &&
			prev.anchor === cur.heading?.anchor &&
			prev.quoted === cur.quoted &&
			prev.by === cur.by &&
			prev.text.length + 1 + cur.text.length <= PASSAGE_MAX
		)
			prev.text = `${prev.text}\n${cur.text}`;
		else
			out.push({
				...(cur.heading ? { heading: cur.heading.text, anchor: cur.heading.anchor } : {}),
				text: cur.text,
				...(cur.quoted ? { quoted: true as const, ...(cur.by ? { by: cur.by } : {}) } : {}),
			});
		cur = null;
	};
	for (const b of blocks) {
		pieces(b.text).forEach((piece, i) => {
			if (cur && (cur.heading !== b.heading || cur.quoted !== b.quoted || cur.by !== b.by)) close();
			if (cur && (cur.text.length >= PASSAGE_MIN || cur.text.length + 1 + piece.length > PASSAGE_MAX)) close();
			// Paragraphs (and list items) a passage joins keep their break.
			cur = cur
				? { ...cur, text: `${cur.text}${i ? " " : "\n"}${piece}` }
				: { ...(b.heading ? { heading: b.heading } : {}), text: piece, ...(b.quoted ? { quoted: true as const } : {}), ...(b.by ? { by: b.by } : {}) };
		});
	}
	close();
	return out;
}

/** Each entry's site-relative url and the number the site prints for it
 *  (`txt / 007`, `demo / 001`), from its place among the published entries
 *  of its kind, newest first (blog.ts postPlaces: the oldest is 001). The
 *  one place both the index and the build's check of it against the site's
 *  collections (src/pages/chat-data/posts.json.ts) get them. */
export function sitePlaces(kind: PostKind, newestFirst: { id: string }[]): { url: string; number: string }[] {
	const places = postPlaces(newestFirst);
	return newestFirst.map(({ id }) => ({
		url: kind === "txt" ? postHref(id) : demoHref(id),
		number: `${kind} / ${padNo(places.get(id)!.no)}`,
	}));
}

/** The index: published entries only, each kind numbered on its own the
 *  way the site numbers it, newest first. */
export function buildPostsIndex(raw: RawEntry[]): PostEntry[] {
	const out: PostEntry[] = [];
	for (const kind of ["txt", "demo"] as const) {
		const live = raw
			.filter((r) => r.kind === kind && r.data.draft !== true)
			.map((r) => ({ r, date: isoDay(r.data.date, `${kind}/${r.slug}`) }))
			// Newest first, as getPosts/getDemos order them; the number counts up
			// from the oldest, among the listed only.
			.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
		const listed = live.filter(({ r }) => r.data.unlisted !== true);
		const places = new Map(sitePlaces(kind, listed.map(({ r }) => ({ id: r.slug }))).map((p, i) => [listed[i]!.r.slug, p]));
		live.forEach(({ r, date }) => {
			const { headings, blocks } = plainText(r.body);
			const description = String(kind === "txt" ? (r.data.excerpt ?? "") : (r.data.description ?? ""));
			out.push({
				kind,
				slug: r.slug,
				title: String(r.data.title ?? ""),
				description,
				date,
				tags: Array.isArray(r.data.tags) ? r.data.tags.map(String) : [],
				...(places.get(r.slug) ?? { url: postHref(r.slug), unlisted: true as const }),
				headings: headings.map((h) => h.text),
				passages: passagesOf(blocks),
			});
		});
	}
	out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.kind < b.kind ? -1 : 1));
	// The Worker's own schema: a build fails here, not a visitor.
	return PostsIndex.parse(out);
}

/** The repo's content folders, relative to its root. */
export const CONTENT = { txt: "src/content/txt", demo: "src/content/demos" } as const;

/** Every .md/.mdx file in the two folders, parsed. */
export function readContent(root: string): RawEntry[] {
	const out: RawEntry[] = [];
	for (const kind of ["txt", "demo"] as const) {
		const dir = join(root, CONTENT[kind]);
		for (const file of readdirSync(dir).sort()) {
			const m = /^(.+)\.mdx?$/.exec(file);
			if (!m) continue;
			const { frontmatter, content } = parseFrontmatter(readFileSync(join(dir, file), "utf8"));
			out.push({ kind, slug: m[1]!, data: frontmatter, body: content });
		}
	}
	return out;
}

/** The index as the file holds it: pretty, one trailing newline. */
export const serialize = (index: PostEntry[]) => `${JSON.stringify(index, null, "\t")}\n`;

// `bun run chat:posts`: writes src/data/posts.json when it changed. Commit it:
// chat-posts.test.ts fails while it's behind the content.
if (import.meta.main) {
	const root = fileURLToPath(new URL("../../", import.meta.url));
	const file = `${root}src/data/posts.json`;
	const text = serialize(buildPostsIndex(readContent(root)));
	let before = "";
	try {
		before = readFileSync(file, "utf8");
	} catch {
		// a first run
	}
	if (before !== text) writeFileSync(file, text);
	console.log(`src/data/posts.json: ${JSON.parse(text).length} entries, ${text.length} bytes${before === text ? " (unchanged)" : ""}`);
}
