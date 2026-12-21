import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { expect, test } from "@playwright/test";

/**
 * THE CHAT'S SCRIPTS STAY SMALL. The page at / asks the /ask Worker for every
 * answer, so its scripts are the transcript and the cards only. This sums every
 * chunk reachable from the page's scripts (static and dynamic imports), gzipped,
 * from the build the suite's web server just made.
 *
 * TO CHANGE THE BUDGET: change it here, in the same commit as the change that
 * needs it, and say why in the commit. Raised deliberately, never to turn a red
 * build green. It sits ~15% over what the scripts are.
 *
 * History: 2026-12-18: 41,892 with the model-picked theme card, editable in
 * place, and its contrast math (#255). 2026-12-16: 36,292 (9 files) with
 * lifting's series, body and calendar cards and the shared hevy-figure; before
 * that 29,832, @whois/chat-protocol on zod/mini. 2026-12-13: 35,619 (6 files),
 * from 78,470 (8) before the page stopped bundling its own engine.
 */
const CHAT_JS_GZIP = 48200;

const ASTRO = join(import.meta.dirname, "..", "dist", "_astro");

test("the chat's scripts are within their gzip budget", () => {
	const html = readFileSync(join(ASTRO, "..", "index.html"), "utf8");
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
	test.info().annotations.push({ type: "gzip", description: `the chat's scripts: ${bytes} bytes (budget ${CHAT_JS_GZIP})` });
	expect(seen.size, "the chat's scripts").toBeGreaterThan(0);
	expect(bytes, "the chat's scripts, gzipped").toBeLessThanOrEqual(CHAT_JS_GZIP);
});
