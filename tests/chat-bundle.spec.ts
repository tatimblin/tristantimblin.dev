import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { expect, test } from "@playwright/test";

/**
 * THE CHAT'S SCRIPTS STAY SMALL. The page at / asks the /ask Worker for every
 * answer, so its scripts are the transcript and the cards only. This walks the
 * chunks the page's scripts reach, in the build the suite's web server just
 * made, gzipped, in three budgets and a total:
 *
 * - SITE: every page's scripts (the ones the bare 404 page loads too:
 *   ClientRouter, the header, Layout's) and what they import.
 * - CHAT_INITIAL: the chat page's own scripts loaded with the shell, before
 *   its first paint is done: the wobble and the early-tap hold.
 * - CHAT_LAZY: what's reachable only through a dynamic import: the client
 *   (src/chat/page.ts) and the cards, loaded after the shell
 *   (src/pages/index.astro). Each is modulepreloaded (astro.config.ts).
 * - The total of all three stays under the one budget the chat had before
 *   the split, CHAT_JS_GZIP.
 *
 * TO CHANGE A BUDGET: change it here, in the same commit as the change that
 * needs it, and say why in the commit. Raised deliberately, never to turn a
 * red build green. Each sits ~10-15% over what the scripts are; the total
 * stays at 48,200.
 *
 * History: 2026-12-22: shell first, the client a dynamic import: site
 * 7,437, the chat's initial 4,511, lazy 34,977; 46,925 in all (45,040
 * before, one budget). 2026-12-18: 41,892 with the model-picked theme
 * card, editable in place, and its contrast math (#255). 2026-12-16: 36,292
 * (9 files) with lifting's series, body and calendar cards and the shared
 * hevy-figure; before that 29,832, @whois/chat-protocol on zod/mini.
 * 2026-12-13: 35,619 (6 files), from 78,470 (8) before the page stopped
 * bundling its own engine.
 */
const CHAT_JS_GZIP = 48200;
const SITE_GZIP = 8500;
const CHAT_INITIAL_GZIP = 5200;
const CHAT_LAZY_GZIP = 38500;

const DIST = join(import.meta.dirname, "..", "dist");
const ASTRO = join(DIST, "_astro");

/** A page's own scripts: its <script src>s, as files in _astro. */
const entries = (page: string) => [...readFileSync(join(DIST, page), "utf8").matchAll(/<script[^>]*src="\/_astro\/([^"]+\.js)"/g)].map((m) => m[1]!);

/** A chunk's imports of its siblings: `import"./x.js"`, `import{a}from"./x.js"`,
 *  `export*from"./x.js"`, and `import("./x.js")` (Vite writes it with
 *  backticks). */
const STATIC = /(?:^|[;}\s/])(?:import|export)\s*(?:[\w$*{},\s]+from\s*)?["']\.\/([^"']+\.js)["']/g;
const DYNAMIC = /import\(\s*["'`]\.\/([^"'`]+\.js)["'`]\s*\)/g;

const chunks = new Map<string, { gzip: number; static: string[]; dynamic: string[] }>();
const chunk = (file: string) => {
	let c = chunks.get(file);
	if (!c) {
		const src = readFileSync(join(ASTRO, file));
		const text = src.toString();
		c = { gzip: gzipSync(src, { level: 9 }).length, static: [...text.matchAll(STATIC)].map((m) => m[1]!), dynamic: [...text.matchAll(DYNAMIC)].map((m) => m[1]!) };
		chunks.set(file, c);
	}
	return c;
};

/** Everything `from` reaches by static imports alone (`dynamic`: by either). */
function closure(from: string[], dynamic = false): Set<string> {
	const seen = new Set<string>();
	const todo = [...from];
	while (todo.length) {
		const file = todo.pop()!;
		if (seen.has(file)) continue;
		seen.add(file);
		const c = chunk(file);
		todo.push(...c.static, ...(dynamic ? c.dynamic : []));
	}
	return seen;
}
const gzip = (files: Iterable<string>) => [...files].reduce((n, f) => n + chunk(f).gzip, 0);
const minus = (a: Set<string>, b: Set<string>) => new Set([...a].filter((f) => !b.has(f)));

/** The chat page's chunks: every page's, its own initial ones, and its lazy ones. */
function split() {
	const page = entries("index.html");
	const everyPage = new Set(entries("404.html"));
	const site = closure(page.filter((f) => everyPage.has(f)));
	const initial = closure(page);
	return { site, initial: minus(initial, site), lazy: minus(closure(page, true), initial) };
}

test("the chat's scripts are within their gzip budgets: the site's, the shell's and the client's", () => {
	const { site, initial, lazy } = split();
	const [s, i, l] = [gzip(site), gzip(initial), gzip(lazy)];
	const largest = [...lazy].sort((a, b) => chunk(b).gzip - chunk(a).gzip)[0]!;
	test.info().annotations.push(
		{ type: "gzip", description: `site ${s} (budget ${SITE_GZIP}), the chat's initial ${i} (budget ${CHAT_INITIAL_GZIP}), lazy ${l} (budget ${CHAT_LAZY_GZIP}); total ${s + i + l} (budget ${CHAT_JS_GZIP})` },
		{ type: "largest lazy chunk", description: `${largest}: ${chunk(largest).gzip}` },
	);
	expect(site.size, "every page's scripts").toBeGreaterThan(0);
	expect(initial.size, "the chat's initial scripts").toBeGreaterThan(0);
	expect(lazy.size, "the chat's client, loaded after the shell").toBeGreaterThan(0);
	expect(s, "every page's scripts, gzipped").toBeLessThanOrEqual(SITE_GZIP);
	expect(i, "the chat page's own initial scripts, gzipped").toBeLessThanOrEqual(CHAT_INITIAL_GZIP);
	expect(l, "the chat's client and cards, loaded after the shell, gzipped").toBeLessThanOrEqual(CHAT_LAZY_GZIP);
	expect(s + i + l, "all of the chat page's scripts, gzipped").toBeLessThanOrEqual(CHAT_JS_GZIP);
});

test("each chunk of the chat's client is modulepreloaded, at low priority", () => {
	const html = readFileSync(join(DIST, "index.html"), "utf8");
	const preloaded = new Set([...html.matchAll(/<link rel="modulepreload" href="\/_astro\/([^"]+\.js)" fetchpriority="low">/g)].map((m) => m[1]!));
	expect([...split().lazy].filter((f) => !preloaded.has(f)), "lazy chunks not preloaded").toEqual([]);
});
