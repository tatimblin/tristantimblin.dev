// Listening history, rolled up in D1 (collect.ts). The plays come from the
// Spotify scrobbler when SCROBBLER is bound (scrobbler.ts), else from
// ListenBrainz; removing the binding is the rollback.

import { requireSecret, type Ctx, type Env, type Source } from "../source";
import { collect } from "./collect";
import { client } from "./listenbrainz";
import { scrobblerClient, type Scrobbler } from "./scrobbler";
import { musicArtist, musicDay, musicHabits, musicRecent, musicStatus, musicTop, musicTrends } from "./tools";

const scrobbler = (env: Env) => (env.SCROBBLER as Scrobbler | undefined) ?? null;

/** The tools' context plus the scrobbler. */
const withScrobbler = (ctx: Ctx, env: Env) => ({ ...ctx, scrobbler: scrobbler(env) });

export const music: Source = {
	name: "music",
	cron: "7 * * * *",
	async collect(env, now) {
		const s = scrobbler(env);
		// LISTENBRAINZ_TOKEN is optional: it only raises the rate limit.
		const lb = s ? scrobblerClient(s) : client(requireSecret(env, "LISTENBRAINZ_USER"), env.LISTENBRAINZ_TOKEN ? String(env.LISTENBRAINZ_TOKEN) : "");
		const r = await collect(env.DB, lb, now);
		return { rows: r.listens, note: `${s ? "scrobbler" : "listenbrainz"}: ${r.status}, ${r.state.counted} counted` };
	},
	tools: {
		recent: (db, i, ctx, env) => musicRecent(db, { window: i.window }, withScrobbler(ctx, env)),
		top: (db, i) => musicTop(db, { kind: i.kind, period: i.period, limit: i.limit }),
		artist: (db, i) => musicArtist(db, { name: i.name }),
		trends: (db, i) => musicTrends(db, { months: i.months }),
		habits: (db) => musicHabits(db),
		day: (db, i, ctx, env) => musicDay(db, { date: i.date }, withScrobbler(ctx, env)),
		status: (db, _i, ctx, env) => musicStatus(db, withScrobbler(ctx, env)),
	},
};
