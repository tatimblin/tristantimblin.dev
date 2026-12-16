// Workouts from Hevy (collect.ts), set by set in D1; the card's JSON and the
// tools are aggregates over them (read.ts, tools.ts).

import { requireSecret, type Source } from "../source";
import { client } from "./api";
import { collect, collectRecent } from "./collect";
import { snapshot } from "./read";
import { hevyLatest, hevyMuscles, hevyProgress, hevySession, hevyLately, hevyStatus, hevyWeeks } from "./tools";

export const hevy: Source = {
	name: "hevy",
	runs: [
		// The whole window, every morning: edits, deletions, the card.
		{ at: "05:45" },
		// While he's likely at the gym (Tuesday, Wednesday and Friday evenings,
		// Thursday afternoon, Saturday daytime), the newest page every 15
		// minutes, until the day's workout is in, so /chat can show a session
		// just finished.
		{ at: "17:00", until: "21:00", every: 15, days: [2, 3, 5], job: "recent", snapshot: false },
		{ at: "14:00", until: "18:00", every: 15, days: [4], job: "recent", snapshot: false },
		{ at: "11:00", until: "16:00", every: 15, days: [6], job: "recent", snapshot: false },
	],
	async collect(env, now, job) {
		const hevy = () => client(requireSecret(env, "HEVY_API_KEY"));
		if (job === "recent") {
			const r = await collectRecent(env.DB, hevy, now);
			return { rows: r.sets, note: r.skipped ? "today's workout is in" : `${r.workouts} workouts, ${r.templates} templates, ${r.requests} requests` };
		}
		const r = await collect(env.DB, hevy(), now);
		return {
			rows: r.sets,
			note: `${r.workouts} workouts${r.full ? " (all)" : ""}, ${r.deleted} deleted, ${r.templates} templates, ${r.requests} requests`,
		};
	},
	snapshot,
	tools: {
		weeks: (db, i, ctx) => hevyWeeks(db, { weeks: i.weeks }, ctx),
		muscles: (db, i, ctx) => hevyMuscles(db, { days: i.days }, ctx),
		status: (db) => hevyStatus(db),
		latest: (db, _, ctx) => hevyLatest(db, ctx),
		session: (db, i, ctx) => hevySession(db, { ago: i.ago }, ctx),
		lately: (db, i, ctx) => hevyLately(db, { weeks: i.weeks }, ctx),
		progress: (db, i, ctx) => hevyProgress(db, { exercise: i.exercise, weeks: i.weeks, limit: i.limit }, ctx),
	},
};
