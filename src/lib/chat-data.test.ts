import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { REGISTRY } from "../../worker/src/capabilities";

// import.meta.glob only runs under Vite, so this reads the glob's file list
// from the source: it must name exactly the chat's datasets. More would put
// data the site never shows raw (pageviews.json) into public chunks; fewer
// would break the page's fallback for a capability.
test("the page bundles exactly the chat's datasets", () => {
	const src = readFileSync(new URL("./chat-data.ts", import.meta.url), "utf8");
	const list = src.match(/import\.meta\.glob<string>\(\[([^\]]*)\]/)?.[1];
	expect(list).toBeDefined();
	const files = [...list!.matchAll(/"\.\.\/data\/([^"]+)"/g)].map((m) => m[1]).sort();
	expect(files).toEqual(REGISTRY.datasets.map((d) => d.name).sort());
});

// /chat-data/<name> is one route per extension (src/pages/chat-data/[name].csv.ts):
// a dataset of a new kind needs its own, or the site never publishes it.
test("every dataset has a /chat-data route for its extension", () => {
	for (const d of REGISTRY.datasets) {
		const ext = d.name.slice(d.name.lastIndexOf("."));
		expect(existsSync(new URL(`../pages/chat-data/[name]${ext}.ts`, import.meta.url))).toBe(true);
	}
});
