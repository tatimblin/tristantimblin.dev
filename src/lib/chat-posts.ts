/**
 * The chat's index of the site's posts and demos (src/data/posts.json): what
 * the /ask Worker's `posts` capability searches (worker/src/tools/posts.ts).
 *
 * Written from src/content by `bun run chat:posts` (tools/chat/posts.ts),
 * which `build` runs first, and committed, so the Worker bundles a copy of
 * it (worker/src/snapshots.ts) and the page's in-browser fallback reads it
 * like any other dataset. src/lib/chat-posts.test.ts fails when the
 * committed copy is behind the content, and the published route
 * (src/pages/chat-data/[name].json.ts) fails the build when its titles,
 * dates, numbers or urls disagree with the site's own collections.
 *
 * Per entry: kind, slug, title, the one-line description, date, tags, the
 * site-relative url, the number the site prints (`txt / 007`, `demo / 001`),
 * the section headings and the opening prose as plain text (MDX imports,
 * components, code, images and markup stripped), capped at EXCERPT_MAX.
 * Drafts never appear, and nothing else from the frontmatter does.
 *
 * Pure but for `readContent`, which reads the two folders with Astro's own
 * frontmatter parser; no astro:content, so a script and a test can run it.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseFrontmatter } from "@astrojs/markdown-remark";
import { PostsIndex, type PostEntry, type PostKind } from "../../worker/src/tools/posts";
import { demoHref, padNo, postHref } from "./blog";

/** The most characters of opening prose an entry keeps. */
export const EXCERPT_MAX = 1500;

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
 *  spans to their text, tags dropped. */
function inline(s: string): string {
	return s
		.replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
		.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/\[([^\]]*)\]\[[^\]]*\]/g, "$1")
		.replace(/<[^>]*>/g, " ")
		.replace(/`([^`]*)`/g, "$1")
		.replace(/(\*\*|__)(.+?)\1/g, "$2")
		.replace(/(^|[\s(])[*_]([^*_\n]+)[*_](?=[\s).,;:!?]|$)/g, "$1$2")
		.replace(/\s+/g, " ")
		.trim();
}

/** A post's body as its headings and its prose, plain text, in order. MDX
 *  `import`/`export` lines, components (`<Sequence … />`, one line or many),
 *  fenced code, images, tables, HTML comments and markup are dropped; a
 *  paragraph is one line of the prose. */
export function plainText(body: string): { headings: string[]; prose: string[] } {
	const headings: string[] = [];
	const prose: string[] = [];
	const lines = body.replace(/<!--[\s\S]*?-->/g, "").replace(/\{\/\*[\s\S]*?\*\/\}/g, "").split("\n");
	let para: string[] = [];
	const flush = () => {
		const p = inline(para.join(" "));
		if (p) prose.push(p);
		para = [];
	};
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i]!;
		const t = line.trim();
		// Fenced code: skip to the closing fence.
		const fence = /^(`{3,}|~{3,})/.exec(t);
		if (fence) {
			flush();
			while (++i < lines.length && !lines[i]!.trim().startsWith(fence[1]!));
			continue;
		}
		if (/^(import|export)\s/.test(t)) {
			flush();
			continue;
		}
		// A component, or block-level HTML: skip to where it closes.
		const comp = /^<([A-Za-z][\w.]*)/.exec(t);
		if (comp) {
			flush();
			const close = new RegExp(`(/>|</${comp[1]!.replace(".", "\\.")}>)\\s*$`);
			while (!close.test(lines[i]!.trim()) && i + 1 < lines.length) i++;
			continue;
		}
		const h = /^#{1,6}\s+(.*?)\s*#*$/.exec(t);
		if (h) {
			flush();
			const text = inline(h[1]!);
			if (text) headings.push(text);
			continue;
		}
		// Images on their own line, tables, rules: no prose.
		if (!t || /^!\[/.test(t) || /^\|/.test(t) || /^([-*_])(\s*\1){2,}$/.test(t)) {
			flush();
			continue;
		}
		para.push(t.replace(/^>\s?/, "").replace(/^(?:[-*+]|\d+[.)])\s+/, ""));
	}
	flush();
	return { headings, prose };
}

/** The opening prose, whole paragraphs while they fit, the last cut at a
 *  word with "…". */
export function excerptOf(prose: string[], max = EXCERPT_MAX): string {
	let out = "";
	for (const p of prose) {
		const next = out ? `${out}\n${p}` : p;
		if (next.length <= max) {
			out = next;
			continue;
		}
		const room = max - (out ? out.length + 1 : 0);
		if (room > 80) {
			const at = p.lastIndexOf(" ", room - 1);
			out = `${out ? `${out}\n` : ""}${p.slice(0, at > 0 ? at : room - 1).replace(/[\s,;:.]+$/, "")}…`;
		}
		break;
	}
	return out;
}

/** The index: published entries only, each kind numbered on its own the
 *  way the site numbers it (the oldest is 001), newest first. */
export function buildPostsIndex(raw: RawEntry[]): PostEntry[] {
	const out: PostEntry[] = [];
	for (const kind of ["txt", "demo"] as const) {
		const live = raw
			.filter((r) => r.kind === kind && r.data.draft !== true)
			.map((r) => ({ r, date: isoDay(r.data.date, `${kind}/${r.slug}`) }))
			// Newest first, as getPosts/getDemos order them; the number counts up
			// from the oldest.
			.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
		live.forEach(({ r, date }, i) => {
			const { headings, prose } = plainText(r.body);
			const description = String(kind === "txt" ? (r.data.excerpt ?? "") : (r.data.description ?? ""));
			out.push({
				kind,
				slug: r.slug,
				title: String(r.data.title ?? ""),
				description,
				date,
				tags: Array.isArray(r.data.tags) ? r.data.tags.map(String) : [],
				url: kind === "txt" ? postHref(r.slug) : demoHref(r.slug),
				number: `${kind} / ${padNo(live.length - i)}`,
				headings,
				excerpt: excerptOf(prose),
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
