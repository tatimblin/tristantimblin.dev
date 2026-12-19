/**
 * THE 2026 HOMEPAGE IS SEALED OFF. src/2026/ keeps the old homepage as a
 * reference (its README); the site going forward must not grow back into it.
 * Every import in src/, theme/ and packages/ is read, and one that resolves
 * into src/2026/ fails the test, unless it is from src/2026/ itself or one of
 * the two pages that render it.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const ROOT = join(import.meta.dir, "..", "..");
const SCANNED = ["src", "theme", "packages"];
const SEALED = "src/2026/";
const RENDERERS = new Set(["src/pages/index.astro", "src/pages/2026/index.astro"]);
// `from "x"`, `import "x"`, `import("x")` and CSS `@import "x"` / `url("x")`.
const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(?\s*|@import\s+(?:url\()?)["']([^"']+)["']/g;

function* files(dir: string): Generator<string> {
	for (const name of readdirSync(dir)) {
		if (name === "node_modules" || name === "dist" || name.startsWith(".")) continue;
		const path = join(dir, name);
		if (statSync(path).isDirectory()) yield* files(path);
		else if (/\.(ts|tsx|js|mjs|astro|css|svelte)$/.test(name)) yield path;
	}
}

/** Each import in `path` that resolves into src/2026/, as "file → specifier". */
export function sealedImports(path: string, text: string): string[] {
	const file = relative(ROOT, path);
	if (file.startsWith(SEALED) || RENDERERS.has(file)) return [];
	return [...text.matchAll(SPECIFIER)]
		.map((m) => m[1])
		.filter((s) => s.startsWith(".") && `${relative(ROOT, resolve(dirname(path), s))}/`.startsWith(SEALED))
		.map((s) => `${file} → ${s}`);
}

describe("src/2026 is sealed", () => {
	test("nothing outside it imports from it", () => {
		const bad = SCANNED.flatMap((dir) => [...files(join(ROOT, dir))].flatMap((p) => sealedImports(p, readFileSync(p, "utf8"))));
		expect(bad, "src/2026 is a reference: copy what you need out of it instead").toEqual([]);
	});

	test("it catches one", () => {
		expect(sealedImports(join(ROOT, "src/chat/x.ts"), `import a from "../2026/widgets";`)).toEqual(["src/chat/x.ts → ../2026/widgets"]);
		expect(sealedImports(join(ROOT, "src/pages/2026/index.astro"), `import Home from "../../2026/Home.astro";`)).toEqual([]);
	});
});
