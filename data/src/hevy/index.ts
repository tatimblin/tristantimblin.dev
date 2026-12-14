// Workouts from Hevy (collect.ts), set by set in D1; the card's JSON and the
// tools are aggregates over them (read.ts, tools.ts).

import { requireSecret, type Source } from "../source";
import { client } from "./api";
import { collect } from "./collect";
import { snapshot } from "./read";
import { hevyMuscles, hevyStatus, hevyWeeks } from "./tools";

/** The tools' clock: now, read once per call. */
const clock = () => ({ now: Math.floor(Date.now() / 1000) });

export const hevy: Source = {
	name: "hevy",
	cron: "47 13 * * *",
	async collect(env, now) {
		const r = await collect(env.DB, client(requireSecret(env, "HEVY_API_KEY")), now);
		return {
			rows: r.sets,
			note: `${r.workouts} workouts${r.full ? " (all)" : ""}, ${r.deleted} deleted, ${r.templates} templates, ${r.requests} requests`,
		};
	},
	snapshot,
	tools: {
		weeks: (db, i) => hevyWeeks(db, { weeks: i.weeks }, clock()),
		muscles: (db, i) => hevyMuscles(db, { days: i.days }, clock()),
		status: (db) => hevyStatus(db),
	},
};
