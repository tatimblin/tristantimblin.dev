import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { CHAT_JS_GZIP, WIDGET_GZIP, WIDGET_GZIP_DEFAULT } from "./budgets";
import { expect, observed, test } from "./fixtures";

/**
 * EACH WIDGET'S SCRIPT STAYS SMALL. A card's client is its own chunk,
 * dist/_astro/widget-<name>.<hash>.js (astro.config.ts names them), and is
 * held to a gzipped size: what a visitor downloads for that card. Reads the
 * build the project's web server just made.
 */

const DIST = join(import.meta.dirname, "..", "..", "dist");
const ASTRO = join(DIST, "_astro");

test("every widget chunk is within its gzip budget", () => {
	const chunks = readdirSync(ASTRO)
		.map((file) => ({ file, name: file.match(/^widget-([a-z0-9-]+)\.[^.]+\.js$/)?.[1] }))
		.filter((c): c is { file: string; name: string } => !!c.name);
	expect(chunks.length, "widget chunks in dist/_astro").toBeGreaterThan(0);
	const sizes: Record<string, number> = {};
	for (const { file, name } of chunks) {
		sizes[name] = gzipSync(readFileSync(join(ASTRO, file)), { level: 9 }).length;
	}
	observed("gzip bytes per widget chunk", sizes, WIDGET_GZIP);
	for (const [name, bytes] of Object.entries(sizes)) {
		expect(bytes, `widget-${name}, gzipped`).toBeLessThanOrEqual(WIDGET_GZIP[name] ?? WIDGET_GZIP_DEFAULT);
	}
});

// The chat's page (/) asks the /ask Worker for every answer, so its scripts are the
// transcript and the cards only. Every chunk reachable from the page's
// scripts, by static or dynamic import.
test("the chat's scripts are within their gzip budget", () => {
	const html = readFileSync(join(DIST, "index.html"), "utf8");
	const todo = [...html.matchAll(/<script[^>]*src="\/_astro\/([^"]+\.js)"/g)].map((m) => m[1]!);
	const seen = new Set<string>();
	let bytes = 0;
	while (todo.length) {
		const file = todo.pop()!;
		if (seen.has(file)) continue;
		seen.add(file);
		const src = readFileSync(join(ASTRO, file));
		bytes += gzipSync(src, { level: 9 }).length;
		for (const m of src.toString().matchAll(/(?:from|import)\s*\(?\s*["']\.\/([^"']+\.js)["']/g)) todo.push(m[1]!);
	}
	observed("gzip bytes of the chat's scripts", { chat: bytes }, { chat: CHAT_JS_GZIP });
	expect(seen.size, "the chat's scripts").toBeGreaterThan(0);
	expect(bytes, "the chat's scripts, gzipped").toBeLessThanOrEqual(CHAT_JS_GZIP);
});
