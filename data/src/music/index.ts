// Listening history, rolled up in D1 (collect.ts). The plays come from the
// Spotify scrobbler when SCROBBLER is bound (scrobbler.ts), else from
// ListenBrainz; removing the binding is the rollback.

import { BadInput, type Env, type Source } from "../source";
import { collect } from "./collect";
import { client } from "./listenbrainz";
import { dayPlays, scrobblerClient, type Scrobbler } from "./scrobbler";
import { artistStory, listeningHabits, listeningTrends, musicStatus, recentListening, topMusic } from "./tools";

const scrobbler = (env: Env) => (env.SCROBBLER as Scrobbler | undefined) ?? null;

export const music: Source = {
	name: "music",
	cron: "7 * * * *",
	async collect(env, now) {
		const s = scrobbler(env);
		const lb = s ? scrobblerClient(s) : client(String(env.LISTENBRAINZ_USER), env.LISTENBRAINZ_TOKEN ? String(env.LISTENBRAINZ_TOKEN) : "");
		const r = await collect(env.DB, lb, now);
		return { rows: r.listens, note: `${s ? "scrobbler" : "listenbrainz"}: ${r.status}, ${r.state.counted} counted` };
	},
	tools: {
		recent: (db, i) => recentListening(db, { window: i.window as string | undefined }),
		top: (db, i) => topMusic(db, i as { kind?: string; period?: string; limit?: number }),
		artist: (db, i) => artistStory(db, { name: i.name as string | undefined }),
		trends: (db, i) => listeningTrends(db, { months: i.months as number | undefined }),
		habits: (db) => listeningHabits(db),
		// Every play on one day, from the scrobbler's raw table.
		async day(_db, i, env) {
			const date = typeof i.date === "string" ? i.date : "";
			if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) throw new BadInput('date is "YYYY-MM-DD"');
			const s = scrobbler(env);
			if (!s) throw new BadInput("day needs the scrobbler");
			const plays = await dayPlays(s, date);
			return { date, plays: plays.length, tracks: plays.map((p) => ({ at: new Date(p.at * 1000).toISOString(), artist: p.artist, track: p.track })) };
		},
		async status(db, _i, env) {
			const s = scrobbler(env);
			if (!s) return { ...(await musicStatus(db)), source: "listenbrainz" };
			// Only the health fields: the rest of the scrobbler's status isn't public.
			const h = await s.status();
			const health = { needsReconnect: h.needs_reconnect, reconnectBy: h.reconnect_by, gaps30d: h.gaps_30d };
			return { ...(await musicStatus(db)), source: "scrobbler", scrobbler: health };
		},
	},
};
