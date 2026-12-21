/** What the lint tests read: the repo's source files, and the CSS in them. */
import { globSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "..", "..");

/** Each file under `dirs` (relative to the repo) matching `pattern`, as an
 *  absolute path; dot-folders, node_modules and dist skipped. */
export const files = (dirs: string[], pattern: string): string[] =>
	dirs.flatMap((dir) =>
		globSync(pattern, { cwd: join(ROOT, dir) })
			.filter((p) => !/(^|\/)(node_modules|dist)\//.test(p))
			.map((p) => join(ROOT, dir, p)),
	);

/** The CSS in a file, comments blanked (newlines kept, so line numbers hold):
 *  all of a stylesheet, the <style> blocks of a component. */
export function cssOf(path: string, text: string): string {
	const blank = (s: string) => s.replace(/[^\n]/g, " ");
	let css = text;
	if (path.endsWith(".astro")) {
		css = "";
		let at = 0;
		for (const m of text.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/g)) {
			const start = m.index! + m[0].indexOf(">") + 1;
			css += blank(text.slice(at, start)) + m[1];
			at = start + m[1]!.length;
		}
		css += blank(text.slice(at));
	}
	return css.replace(/\/\*[\s\S]*?\*\//g, blank);
}
