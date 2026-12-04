/**
 * NO :has() ON THE WIDGET GRID. Blink re-matches a :has() subject on every
 * node inserted beneath it (whatever the argument names), and the grid is
 * above every widget: each card that mounts, or redraws its SVG, as the page
 * scrolls re-styles the whole grid. `.ds-widget-grid:has(.wx-videos)` cost a
 * phone scroll pass 166 such invalidations; videos.css keys on
 * `.home .ds-widget-grid` instead.
 *
 * Every selector in src/ and theme/ (stylesheets, and the <style> blocks of
 * .astro components) is read, and a :has() whose subject compound names
 * .ds-widget-grid fails the test. A :has() on a card or anything inside one
 * re-matches only for its own subtree, and is not this rule's business.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = join(import.meta.dir, "..", "..");
const SCANNED = ["src", "theme"];
const GRID = /\.ds-widget-grid(?![-\w])/;

function* files(dir: string): Generator<string> {
	for (const name of readdirSync(dir)) {
		if (name === "node_modules" || name === "dist" || name.startsWith(".")) continue;
		const path = join(dir, name);
		if (statSync(path).isDirectory()) yield* files(path);
		else if (/\.(css|astro)$/.test(name)) yield path;
	}
}

/** The CSS in a file, comments blanked (newlines kept, so line numbers hold):
 *  all of a stylesheet, the <style> blocks of a component. */
function cssOf(path: string, text: string): string {
	const blank = (s: string) => s.replace(/[^\n]/g, " ");
	let css = text;
	if (path.endsWith(".astro")) {
		css = "";
		let at = 0;
		for (const m of text.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/g)) {
			const start = m.index! + m[0].indexOf(">") + 1;
			css += blank(text.slice(at, start)) + m[1];
			at = start + m[1].length;
		}
		css += blank(text.slice(at));
	}
	return css.replace(/\/\*[\s\S]*?\*\//g, blank);
}

/** The compound selector a `:has(` at `at` belongs to: back to the nearest
 *  combinator, or the open paren of a wrapper such as :global(), at depth 0. */
function subjectOf(css: string, at: number): string {
	let depth = 0;
	let i = at;
	while (i > 0) {
		const c = css[i - 1];
		if (c === ")") depth++;
		else if (c === "(") {
			if (depth === 0) break;
			depth--;
		} else if (depth === 0 && /[\s>+~,{};]/.test(c)) break;
		i--;
	}
	return css.slice(i, at);
}

/** `file:line selector` for each :has() whose subject is the widget grid. */
export function lint(file: string, text: string): string[] {
	const css = cssOf(file, text);
	const found: string[] = [];
	for (const m of css.matchAll(/:has\(/g)) {
		const subject = subjectOf(css, m.index!);
		if (GRID.test(subject)) {
			found.push(`${file}:${css.slice(0, m.index!).split("\n").length} ${subject}:has(…)`);
		}
	}
	return found;
}

describe("the widget grid is never a :has() subject", () => {
	test("in src/ and theme/", () => {
		const bad: string[] = [];
		for (const dir of SCANNED) {
			for (const path of files(join(ROOT, dir))) bad.push(...lint(relative(ROOT, path), readFileSync(path, "utf8")));
		}
		expect(bad, "key the rule on a class or a page hook instead (see this file's header)").toEqual([]);
	});

	test("the reader", () => {
		const css = `
			.ds-widget-grid:has(.wx-videos) { a: b }
			/* .ds-widget-grid:has(.x) { } */
			.home .ds-widget-grid:has(> .x), .ds-card:has(.ds-widget-grid) { a: b }
			.ds-widget-grid .wx-videos__line:has([data-vc-loc]:empty) { a: b }
			.ds-widget-grid-x:has(.x) { a: b }
		`;
		expect(lint("x.css", css)).toEqual(["x.css:2 .ds-widget-grid:has(…)", "x.css:4 .ds-widget-grid:has(…)"]);
		const astro = `---\nconst s = ".ds-widget-grid:has(.x)";\n---\n<style>\n:global(.ds-widget-grid:not(.y):has(.x)) { a: b }\n</style>`;
		expect(lint("x.astro", astro)).toEqual(["x.astro:5 .ds-widget-grid:not(.y):has(…)"]);
	});
});
