#!/usr/bin/env bun
/**
 * Hevy workouts — total count, the last seven days, recent sessions and the
 * muscle groups trained over the last month.
 *
 * Mirrors tools/volo/fetch.mjs: the nightly Action runs this, it writes
 * src/data/hevy.json, and the workflow commits the file if it changed. Astro
 * imports the JSON in frontmatter, so no credential reaches the browser.
 *
 * Hevy's public API (https://api.hevyapp.com, docs at developers.hevy.com)
 * takes a personal key, which needs Hevy Pro, in an `api-key` header. THE KEY
 * CAN WRITE: it creates and edits workouts as the account. This script only
 * makes GET requests.
 *
 * What is published, and what is not, is decided in lib.mjs summarise().
 *
 * Manual run:
 *   set -a && . ./.env && set +a && bun tools/hevy/fetch.mjs
 */
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { MUSCLE_WINDOW_DAYS, addDays, localDate, summarise } from "./lib.mjs";

const OUT_PATH = fileURLToPath(new URL("../../src/data/hevy.json", import.meta.url));

const BASE = "https://api.hevyapp.com/v1";
const PAGE_SIZE = 10; // the API's maximum for /workouts

const key = process.env.HEVY_API_KEY;
if (!key) {
	console.error("HEVY_API_KEY is not set.");
	process.exit(1);
}
if (process.env.GITHUB_ACTIONS) console.log(`::add-mask::${key}`);

async function get(path) {
	const response = await fetch(`${BASE}${path}`, {
		headers: { "api-key": key, accept: "application/json" },
		signal: AbortSignal.timeout(30_000),
	});
	if (!response.ok) {
		throw new Error(
			`${response.status} ${response.statusText} from Hevy ${path.split("?")[0]}` +
				(response.status === 401 ? " (bad or revoked API key, or Pro lapsed)" : ""),
		);
	}
	return response.json();
}

const today = localDate(new Date().toISOString());
const since = addDays(today, -(MUSCLE_WINDOW_DAYS - 1));

/** Workouts arrive newest first; stop paging once a page reaches past the window. */
async function recentWorkouts() {
	const workouts = [];
	for (let page = 1; ; page += 1) {
		const body = await get(`/workouts?page=${page}&pageSize=${PAGE_SIZE}`);
		workouts.push(...body.workouts);
		const oldest = body.workouts.at(-1);
		if (page >= body.page_count || !oldest || localDate(oldest.start_time) < since) break;
	}
	return workouts;
}

const [{ workout_count: count }, { data: user }, fetched] = await Promise.all([
	get("/workouts/count"),
	get("/user/info"),
	recentWorkouts(),
]);

// Stale-read guard: an account with workouts that returns none means the API
// changed under us. Write nothing rather than an empty widget.
if (!count || fetched.length === 0) {
	console.error(`Hevy returned count=${count} and ${fetched.length} workouts. Not writing.`);
	process.exit(1);
}

// Keep the window, but never fewer than the recent list wants.
const workouts = fetched.filter(
	(w, i) => i < 5 || localDate(w.start_time) >= since,
);

const ids = [...new Set(workouts.flatMap((w) => w.exercises.map((e) => e.exercise_template_id)))];
const templates = new Map(
	await Promise.all(ids.map(async (id) => [id, await get(`/exercise_templates/${id}`)])),
);

const summary = summarise({ count, workouts, templates, today, user });
await writeFile(OUT_PATH, `${JSON.stringify(summary, null, "\t")}\n`);
console.log(
	`Wrote ${OUT_PATH}: ${count} workouts, ${summary.weekCount} this week, ` +
		`${Object.keys(summary.muscles).length} muscle groups.`,
);
