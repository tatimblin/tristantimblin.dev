import { readdirSync, readFileSync } from "node:fs";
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
 * - CHAT_CLIENT: what the page's own dynamic import reaches: the client
 *   (src/chat/page.ts), loaded after the shell (src/pages/index.astro).
 *   Each of its chunks is modulepreloaded (astro.config.ts).
 * - CHAT_CARDS: what only the client's dynamic import reaches: the card
 *   layer (src/chat/card-layer.ts), loaded when the browser is first idle,
 *   with what keeps a now playing card live (src/chat/live-track.ts).
 *   Not preloaded: it would share the link with the shell again.
 * - The total of all four stays under CHAT_JS_GZIP.
 *
 * TO CHANGE A BUDGET: change it here, in the same commit as the change that
 * needs it, and say why in the commit. Raised deliberately, never to turn a
 * red build green. Each sits ~10-15% over what the scripts are; the total
 * stays at 48,200.
 *
 * History: 2026-12-22: the live track with the card layer: site 7,437,
 * the chat's initial 4,478, the client 20,236 (22,626 before), the cards
 * 10,374 (8,059); 42,525 in all. The client's budget comes down to 23,000,
 * the cards' goes up to 12,000.
 * 2026-12-22: zod off the page (the schemas run on zod-lite,
 * astro.config.ts): site 7,437, the chat's initial 4,496, the client 22,626
 * (29,318 before), the cards 8,059; 42,618 in all, and the total's
 * ceiling back to 48,200.
 * 2026-12-22: the card layer lazy: site 7,402, the chat's initial
 * 4,468, the client 29,378 (35,071 before), the cards 8,074; 49,322 in all.
 * The total ceiling went from 48,200 to 50,000 for it: a chunk split off
 * gzips apart from the rest, and the bindings it shares with the client
 * are exported and imported by name (+2.3 KB in all), for a client 5.7 KB
 * lighter before it's ready.
 * 2026-12-22: shell first, the client a dynamic import: site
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
const CHAT_CLIENT_GZIP = 23000;
const CHAT_CARDS_GZIP = 12000;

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

/** The chat page's chunks: every page's, its own initial ones, the client
 *  its script imports, and the cards the client imports. */
function split() {
	const page = entries("index.html");
	const everyPage = new Set(entries("404.html"));
	const site = closure(page.filter((f) => everyPage.has(f)));
	const initial = closure(page);
	const client = minus(closure(page.flatMap((f) => chunk(f).dynamic)), initial);
	const all = closure(page, true);
	const cards = minus(closure([...all].filter((f) => f.startsWith("chat-cards."))), new Set([...initial, ...client]));
	// Anything else lazy is a chunk no budget names.
	const other = minus(all, new Set([...initial, ...client, ...cards]));
	return { site, initial: minus(initial, site), client, cards, other };
}

test("the chat's scripts are within their gzip budgets: the site's, the shell's, the client's and the cards'", () => {
	const { site, initial, client, cards, other } = split();
	expect([...other], "lazy chunks outside the client and the cards").toEqual([]);
	const [s, i, c, k] = [gzip(site), gzip(initial), gzip(client), gzip(cards)];
	const largest = [...client, ...cards].sort((a, b) => chunk(b).gzip - chunk(a).gzip)[0]!;
	test.info().annotations.push(
		{
			type: "gzip",
			description: `site ${s} (budget ${SITE_GZIP}), the chat's initial ${i} (budget ${CHAT_INITIAL_GZIP}), the client ${c} (budget ${CHAT_CLIENT_GZIP}), the cards ${k} (budget ${CHAT_CARDS_GZIP}); total ${s + i + c + k} (budget ${CHAT_JS_GZIP})`,
		},
		{ type: "largest lazy chunk", description: `${largest}: ${chunk(largest).gzip}` },
	);
	expect(site.size, "every page's scripts").toBeGreaterThan(0);
	expect(initial.size, "the chat's initial scripts").toBeGreaterThan(0);
	expect(client.size, "the chat's client, loaded after the shell").toBeGreaterThan(0);
	expect(cards.size, "the card layer, its own chunk after the client").toBeGreaterThan(0);
	expect(s, "every page's scripts, gzipped").toBeLessThanOrEqual(SITE_GZIP);
	expect(i, "the chat page's own initial scripts, gzipped").toBeLessThanOrEqual(CHAT_INITIAL_GZIP);
	expect(c, "the chat's client, loaded after the shell, gzipped").toBeLessThanOrEqual(CHAT_CLIENT_GZIP);
	expect(k, "the card layer, loaded when the browser is idle, gzipped").toBeLessThanOrEqual(CHAT_CARDS_GZIP);
	expect(s + i + c + k, "all of the chat page's scripts, gzipped").toBeLessThanOrEqual(CHAT_JS_GZIP);
});

test("the client's chunks are modulepreloaded, at low priority, and the cards' aren't", () => {
	const html = readFileSync(join(DIST, "index.html"), "utf8");
	const preloaded = new Set([...html.matchAll(/<link rel="modulepreload" href="\/_astro\/([^"]+\.js)" fetchpriority="low">/g)].map((m) => m[1]!));
	const { client, cards } = split();
	expect([...client].filter((f) => !preloaded.has(f)), "client chunks not preloaded").toEqual([]);
	expect([...cards].filter((f) => preloaded.has(f)), "card chunks preloaded with the shell").toEqual([]);
});

test("no page's scripts carry zod: the schemas run on zod-lite", () => {
	// zod's classes are named $Zod… and keep their state under _zod, minified or not.
	const zod = readdirSync(ASTRO).filter((f) => f.endsWith(".js") && /\$Zod|\b_zod\b/.test(readFileSync(join(ASTRO, f), "utf8")));
	expect(zod, "chunks with zod in them").toEqual([]);
});
