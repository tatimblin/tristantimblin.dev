#!/usr/bin/env bun
/**
 * Pulls snapshots from the Data Worker into src/data, for the sources it now
 * collects (lib.mjs PULLS), so the site keeps building from committed files.
 * The nightly runs this after the Worker's 13:47 UTC runs and commits what
 * changed, as it does for its own fetchers. (Volo's run is Wednesdays and
 * Thursdays only: lib.mjs knows its snapshot may be days old.)
 *
 *   bun tools/data/pull.mjs bike volo [more…]
 *
 * DATA_URL is the Worker's origin (default below). A snapshot that fails its
 * check or is stale leaves the committed file alone and exits 1, so the
 * nightly goes red without committing it.
 */
import { readdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { hevyText, pretty, PULLS, staleness } from "./lib.mjs";

const BASE = process.env.DATA_URL || "https://tristantimblin-data.tatimblin.workers.dev";
const root = (p) => fileURLToPath(new URL(`../../${p}`, import.meta.url));

/** A post or demo slug for every .md/.mdx file in src/content/<dir>. */
async function slugs(dir) {
	const files = await readdir(root(`src/content/${dir}`), { withFileTypes: true });
	return files.filter((f) => f.isFile() && /\.(md|mdx)$/.test(f.name)).map((f) => f.name.replace(/\.(md|mdx)$/, ""));
}

/** Snapshot text → the file's text, formatted as its old fetcher wrote it. */
const TRANSFORMS = {
	pretty: async (text) => pretty(JSON.parse(text)),
	hevy: async (text) => hevyText(JSON.parse(text)),
	async pageviews(text) {
		const { forSite } = await import("../../data/src/pageviews/site.ts");
		return pretty(forSite(JSON.parse(text), { posts: await slugs("txt"), demos: await slugs("demos") }));
	},
};

const names = process.argv.slice(2);
if (!names.length || names.some((n) => !PULLS[n])) {
	console.error(`Usage: pull.mjs <${Object.keys(PULLS).join("|")}>…`);
	process.exit(2);
}

let failed = false;
for (const name of names) {
	const { file, check, transform, maxAgeMs } = PULLS[name];
	try {
		const res = await fetch(`${BASE}/v1/snapshot/${name}`);
		if (!res.ok) throw new Error(`HTTP ${res.status}`);
		const now = Date.now();
		const stale = staleness(res.headers.get("x-built-at"), now, maxAgeMs?.(now));
		if (stale) throw new Error(stale);
		const text = await res.text();
		const next = transform ? await TRANSFORMS[transform](text) : text;
		const prev = await readFile(root(file), "utf8").catch(() => null);
		const refused = check(next, prev);
		if (refused) throw new Error(`refused: ${refused}`);
		if (next !== prev) await writeFile(root(file), next);
		console.log(`${name}: ${next === prev ? "unchanged" : `wrote ${file}`}`);
	} catch (err) {
		failed = true;
		console.error(`::error::${name}: ${err.message}. ${file} left as committed.`);
	}
}
process.exit(failed ? 1 : 0);
