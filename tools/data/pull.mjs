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
 * amc's one snapshot lands in two files, amc.json and amc-films.json: both
 * pass their checks or neither is written.
 *
 * DATA_URL is the Worker's origin (default below). A snapshot that fails its
 * check or is stale leaves the committed file alone and exits 1, so the
 * nightly goes red without committing it.
 */
import { readdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { amcFiles, hevyText, pretty, PULLS, staleness } from "./lib.mjs";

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
	amc: async (text) => amcFiles(JSON.parse(text)),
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
	const { transform, maxAgeMs } = PULLS[name];
	const files = PULLS[name].files ?? [{ file: PULLS[name].file, check: PULLS[name].check }];
	const where = files.map((f) => f.file).join(" and ");
	try {
		const res = await fetch(`${BASE}/v1/snapshot/${name}`);
		if (!res.ok) throw new Error(`HTTP ${res.status}`);
		const now = Date.now();
		const stale = staleness(res.headers.get("x-built-at"), now, maxAgeMs?.(now));
		if (stale) throw new Error(stale);
		const text = await res.text();
		const out = transform ? await TRANSFORMS[transform](text) : text;
		const nexts = Array.isArray(out) ? out : [out];
		if (nexts.length !== files.length) throw new Error(`${nexts.length} texts for ${files.length} files`);
		// Every file checked before any is written.
		const writes = [];
		for (const [i, { file, check }] of files.entries()) {
			const prev = await readFile(root(file), "utf8").catch(() => null);
			const refused = check(nexts[i], prev);
			if (refused) throw new Error(`refused ${file}: ${refused}`);
			if (nexts[i] !== prev) writes.push([file, nexts[i]]);
		}
		for (const [file, next] of writes) await writeFile(root(file), next);
		console.log(`${name}: ${writes.length ? `wrote ${writes.map(([f]) => f).join(" and ")}` : "unchanged"}`);
	} catch (err) {
		failed = true;
		console.error(`::error::${name}: ${err.message}. ${where} left as committed.`);
	}
}
process.exit(failed ? 1 : 0);
