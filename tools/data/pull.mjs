#!/usr/bin/env bun
/**
 * Pulls snapshots from the Data Worker into src/data, for the sources it now
 * collects (lib.mjs PULLS), so the site keeps building from committed files.
 * The nightly runs this after the Worker's 13:47 UTC run and commits what
 * changed, as it does for its own fetchers.
 *
 *   bun tools/data/pull.mjs bike [more…]
 *
 * DATA_URL is the Worker's origin (default below). A snapshot that fails its
 * check or is stale leaves the committed file alone and exits 1, so the
 * nightly goes red without committing it.
 */
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { PULLS, staleness } from "./lib.mjs";

const BASE = process.env.DATA_URL || "https://tristantimblin-data.tatimblin.workers.dev";
const root = (p) => fileURLToPath(new URL(`../../${p}`, import.meta.url));

const names = process.argv.slice(2);
if (!names.length || names.some((n) => !PULLS[n])) {
	console.error(`Usage: pull.mjs <${Object.keys(PULLS).join("|")}>…`);
	process.exit(2);
}

let failed = false;
for (const name of names) {
	const { file, check } = PULLS[name];
	try {
		const res = await fetch(`${BASE}/v1/snapshot/${name}`);
		if (!res.ok) throw new Error(`HTTP ${res.status}`);
		const stale = staleness(res.headers.get("x-built-at"));
		if (stale) throw new Error(stale);
		const next = await res.text();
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
