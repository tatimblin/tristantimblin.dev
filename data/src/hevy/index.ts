// Workouts from Hevy, pushed by its webhook (collect.ts collectOne), set by
// set in D1; the card's JSON and the tools are aggregates over them (read.ts,
// tools.ts).

import { requireSecret, type Source } from "../source";
import { client } from "./api";
import { collectOne } from "./collect";
import { snapshot } from "./read";
import { hevyMuscles, hevyProgress, hevySession, hevyLately, hevyStatus } from "./tools";

export const hevy: Source = {
	name: "hevy",
	// No Hevy request: the webhook has written everything. The morning run
	// only rebuilds the homepage card's snapshot from D1, before the site's
	// nightly pull.
	runs: [{ at: "05:45" }],
	async collect() {
		return { rows: 0, note: "snapshot only" };
	},
	// Hevy calls on every saved workout with {workoutId}, and the
	// Authorization header set beside the URL on developers.hevy.com.
	async webhook(env, req, now) {
		const token = typeof env.HEVY_WEBHOOK_TOKEN === "string" ? env.HEVY_WEBHOOK_TOKEN : "";
		if (!token || !(await same(req.headers.get("authorization") ?? "", token))) return false;
		const raw = await req.text();
		let body: { workoutId?: unknown } | null = null;
		try {
			body = JSON.parse(raw);
		} catch {}
		const id = typeof body?.workoutId === "string" ? body.workoutId : "";
		// The last delivery as it came (body, content type, time): PRIVATE, read with wrangler d1.
		const seen = JSON.stringify({ at: now, contentType: req.headers.get("content-type"), userAgent: req.headers.get("user-agent"), body: raw.slice(0, 2000) });
		return async () => {
			await env.DB.prepare("INSERT OR REPLACE INTO hevy_state (key, value) VALUES ('webhook_last', ?1)").bind(seen).run();
			if (!id) return;
			const r = await collectOne(env.DB, client(requireSecret(env, "HEVY_API_KEY")), id, now);
			console.log(JSON.stringify({ event: "webhook", source: "hevy", ...r }));
			// /chat posts it unasked while it's fresh (the ask Worker's Moments).
			const ask = env.ASK as { workout(id: string): Promise<unknown> } | undefined;
			await ask?.workout(id).catch((e: unknown) => console.log(JSON.stringify({ event: "moment", source: "hevy", error: String(e) })));
		};
	},
	snapshot,
	tools: {
		muscles: (db, i, ctx) => hevyMuscles(db, { days: i.days }, ctx),
		status: (db) => hevyStatus(db),
		session: (db, i, ctx) => hevySession(db, { ago: i.ago, weekday: i.weekday, id: i.id }, ctx),
		lately: (db, i, ctx) => hevyLately(db, { weeks: i.weeks }, ctx),
		progress: (db, i, ctx) => hevyProgress(db, { exercise: i.exercise, weeks: i.weeks, limit: i.limit }, ctx),
	},
};

/** Equal strings, in time that doesn't depend on where they differ. */
async function same(a: string, b: string) {
	const enc = new TextEncoder();
	const [x, y] = await Promise.all([a, b].map((v) => crypto.subtle.digest("SHA-256", enc.encode(v))));
	const p = new Uint8Array(x!), q = new Uint8Array(y!);
	let d = 0;
	for (let i = 0; i < p.length; i++) d |= p[i]! ^ q[i]!;
	return d === 0;
}
