// Workouts from Hevy (collect.ts), set by set in D1; the card's JSON and the
// tools are aggregates over them (read.ts, tools.ts).

import type { Source } from "../source";
import { client } from "./api";
import { collect } from "./collect";
import { snapshot } from "./read";
import { hevyStatus, muscleFocus, trainingWeeks } from "./tools";

export const hevy: Source = {
	name: "hevy",
	cron: "47 13 * * *",
	async collect(env, now) {
		if (!env.HEVY_API_KEY) throw new Error("HEVY_API_KEY is not set");
		const r = await collect(env.DB, client(String(env.HEVY_API_KEY)), now);
		return {
			rows: r.sets,
			note: `${r.workouts} workouts${r.full ? " (all)" : ""}, ${r.deleted} deleted, ${r.templates} templates, ${r.requests} requests`,
		};
	},
	snapshot,
	tools: {
		weeks: (db, i) => trainingWeeks(db, { weeks: i.weeks }),
		muscles: (db, i) => muscleFocus(db, { days: i.days }),
		status: (db) => hevyStatus(db),
	},
};
