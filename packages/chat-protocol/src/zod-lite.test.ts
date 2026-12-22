// zod-lite answers what zod answers: every case in zod-lite.parity.ts (the
// fixtures, the variants, the events and messages the page reads, and
// their mutations) run through the protocol's schemas on zod here and on
// zod-lite in a second process, case by case.

import { expect, test } from "bun:test";
import { spawn } from "bun";
import { answers, inputs, REFUSED, TARGETS, WITNESSES, world } from "./zod-lite.parity";
import { readFrame } from "./parts/frame";
import { ThemeData } from "./cards/theme";
import { parseEvent } from "./events";

const here = (f: string) => JSON.stringify(new URL(f, import.meta.url).pathname);

/** The second process: zod/mini is zod-lite there (as in the page's build,
 *  astro.config.ts), for the parity cases and all they import. The filter
 *  is zod's file layout; if it ever misses, world() below says so. */
const LITE_WORLD = `
Bun.plugin({
	name: "zod-lite",
	setup(build) {
		build.onLoad({ filter: /\\/node_modules\\/zod\\/(?:v4\\/)?mini\\/index\\.js$/ }, () => ({ contents: ${JSON.stringify(`export * from ${here("./zod-lite.ts")};`)}, loader: "js" }));
	},
});
(await import(${here("./zod-lite.parity.ts")})).main();
`;

test(
	"zod-lite accepts, refuses and reads every case as zod does",
	async () => {
		const child = spawn([process.execPath, "-e", LITE_WORLD], { stdout: "pipe", stderr: "inherit" });
		const zod = answers();
		const lite = (await new Response(child.stdout).json()) as { world: string; answers: Record<string, string[]> };
		expect(await child.exited).toBe(0);
		expect([world(), lite.world]).toEqual(["zod", "zod-lite"]);

		const differ: string[] = [];
		let cases = 0;
		for (const t of TARGETS) {
			const [z, l] = [zod[t.name]!, lite.answers[t.name]!];
			expect(l.length, t.name).toBe(z.length);
			// Each target has cases read and cases refused.
			const refused = z.filter((a) => REFUSED.has(a as string)).length;
			expect(refused, t.name).toBeGreaterThan(0);
			expect(refused, t.name).toBeLessThan(z.length);
			cases += z.length;
			const xs = z.some((a, i) => a !== l[i]) ? inputs(t) : [];
			z.forEach((a, i) => {
				if (a !== l[i] && differ.length < 10) differ.push(`${t.name} #${i}: ${JSON.stringify(xs[i])?.slice(0, 400)}`);
			});
		}
		expect(differ, "cases zod-lite answers differently").toEqual([]);
		expect(cases).toBeGreaterThan(100_000);
	},
	{ timeout: 60_000 },
);

test("the cases include each default, transform and cleaning the page relies on", () => {
	expect(readFrame(WITNESSES.exact)?.parts[0]).toEqual({ type: "figure", display: "3", exact: true });
	const rows = readFrame(WITNESSES.detail)?.parts[0];
	expect(rows?.type === "rows" && rows.rows.map((r) => r.detail)).toEqual([`${`vs ${"The Longest Team Name ".repeat(4)}· semifinal`.slice(0, 79).trimEnd()}…`, `${"x".repeat(76)}…`]);
	expect(readFrame(WITNESSES.href)?.parts).toEqual([{ type: "figure", display: "3", href: "https://example.com/a", exact: true }]);
	expect(ThemeData.parse(WITNESSES.shared).shared).toBe(false);
	expect(parseEvent(WITNESSES.clean)).toEqual({ type: "text", id: "t9", delta: "abc" });
});
