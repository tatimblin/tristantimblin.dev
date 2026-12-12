// Listening history from ListenBrainz (collect.ts), rolled up in D1.

import type { Source } from "../source";
import { collect } from "./collect";
import { client } from "./listenbrainz";
import { artistStory, listeningHabits, listeningTrends, musicStatus, recentListening, topMusic } from "./tools";

export const music: Source = {
	name: "music",
	cron: "7 * * * *",
	async collect(env, now) {
		const r = await collect(env.DB, client(String(env.LISTENBRAINZ_USER), env.LISTENBRAINZ_TOKEN ? String(env.LISTENBRAINZ_TOKEN) : ""), now);
		return { rows: r.listens, note: `${r.status}, ${r.state.counted} counted` };
	},
	tools: {
		recent: (db, i) => recentListening(db, { window: i.window as string | undefined }),
		top: (db, i) => topMusic(db, i as { kind?: string; period?: string; limit?: number }),
		artist: (db, i) => artistStory(db, { name: i.name as string | undefined }),
		trends: (db, i) => listeningTrends(db, { months: i.months as number | undefined }),
		habits: (db) => listeningHabits(db),
		status: (db) => musicStatus(db),
	},
};
