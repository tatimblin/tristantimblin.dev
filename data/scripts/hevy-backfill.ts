#!/usr/bin/env bun
// Replays every stored Hevy workout through the data Worker's own webhook,
// as if it had always run: each POST is one {"workoutId"} delivery, which
// GETs that workout from Hevy and stores its raw JSON (hevy_workouts.json),
// its sets, any template D1 lacks and, once, the username. Same code path as
// a live delivery; safe to repeat.
//
//   cd data
//   HEVY_WEBHOOK_TOKEN=... bun scripts/hevy-backfill.ts --dry-run
//   HEVY_WEBHOOK_TOKEN=... bun scripts/hevy-backfill.ts [--limit N]
//
// --local reads the ids from the local D1 and posts to `bun run dev`
// (http://localhost:8787) instead; --url overrides where it posts.
//
// One POST every 1.2 s: each delivery is its own invocation (its own 50
// outside requests), and Hevy rate-limits a burst. The Worker answers 200 at
// once and does the work after, so a 200 means delivered; check the result
// with the `status` tool or `SELECT COUNT(json) FROM hevy_workouts`.

import { parseArgs } from "node:util";

const REMOTE = "https://tristantimblin-data.tatimblin.workers.dev";
const LOCAL = "http://localhost:8787";
const SPACING_MS = 1_200;

const { values: args } = parseArgs({
	options: {
		"dry-run": { type: "boolean", default: false },
		limit: { type: "string" },
		local: { type: "boolean", default: false },
		url: { type: "string" },
	},
});
const limit = args.limit === undefined ? Infinity : Number(args.limit);
if (!(limit > 0) || (limit !== Infinity && !Number.isInteger(limit))) throw new Error("--limit is a whole number above 0");
const endpoint = `${args.url ?? (args.local ? LOCAL : REMOTE)}/v1/hevy/webhook`;
const token = process.env.HEVY_WEBHOOK_TOKEN ?? "";
if (!token && !args["dry-run"]) throw new Error("HEVY_WEBHOOK_TOKEN is not set (the Authorization value set beside the webhook URL on developers.hevy.com)");

/** Every stored workout id, oldest first, from D1 through wrangler. */
async function workoutIds(): Promise<string[]> {
	const cmd = ["bunx", "wrangler@4.173.1", "d1", "execute", "tristantimblin-data", args.local ? "--local" : "--remote", "--json", "--command", "SELECT id FROM hevy_workouts ORDER BY start_time"];
	const p = Bun.spawn(cmd, { cwd: new URL("..", import.meta.url).pathname, stdout: "pipe", stderr: "inherit" });
	const out = await new Response(p.stdout).text();
	if ((await p.exited) !== 0) throw new Error(`${cmd.join(" ")} failed`);
	const [first] = JSON.parse(out) as { results: { id: string }[] }[];
	if (!first?.results) throw new Error(`unexpected wrangler output: ${out.slice(0, 200)}`);
	return first.results.map((r) => r.id);
}

const all = await workoutIds();
const ids = all.slice(0, limit === Infinity ? undefined : limit);
console.log(`${all.length} workouts stored; ${args["dry-run"] ? "would post" : "posting"} ${ids.length} to ${endpoint}, one every ${SPACING_MS / 1000} s`);

let failed = 0;
for (const [i, workoutId] of ids.entries()) {
	const body = JSON.stringify({ workoutId });
	const n = `[${i + 1}/${ids.length}]`;
	if (args["dry-run"]) {
		console.log(`${n} POST ${endpoint} ${body}`);
		continue;
	}
	if (i > 0) await Bun.sleep(SPACING_MS);
	try {
		const res = await fetch(endpoint, { method: "POST", headers: { authorization: token, "content-type": "application/json" }, body });
		console.log(`${n} ${workoutId} ${res.status} ${(await res.text()).slice(0, 80)}`);
		if (!res.ok) failed++;
		// A 401 is the token: every later post would fail the same way.
		if (res.status === 401) break;
	} catch (e) {
		failed++;
		console.log(`${n} ${workoutId} failed: ${e}`);
	}
}
if (failed) {
	console.error(`${failed} failed`);
	process.exit(1);
}
