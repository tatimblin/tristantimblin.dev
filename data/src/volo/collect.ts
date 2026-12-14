// The Volo run: one webRefresh, one Seasons query, the whole history.
//
// - The rotated refresh token is in KV before any of this run's data is
//   written (api.ts); a failed KV write fails the run with nothing written.
// - The query answers with every season, so a run replaces both tables in one
//   batch. tools/volo/lib.mjs turns the answer into the file's seasons, with
//   the nightly's guards: no registrations, or not one recorded result, is
//   broken auth and fails rather than writing.
// - History doesn't shrink: fewer seasons, or fewer recorded results, than
//   D1 holds is another account or a broken answer, and fails too.

import { chunks, type DB } from "../db";
import { parseSeasons, SEASONS } from "../../../tools/volo/lib.mjs";
import type { Tokens } from "../tokens";
import { authenticate, graphql, type Fetch } from "./api";

export interface Deps {
	fetch: Fetch;
	tokens: Tokens;
}

/** One of the file's games (tools/volo/lib.mjs toGame). */
export interface Game {
	startTime: string;
	opponent: string;
	opponentRank: number | null;
	opponentSeed: number | null;
	playoff: boolean;
	round: string | null;
	roundOrder: number | null;
	week: number | null;
	result: "W" | "L" | "T" | null;
	for: number | null;
	against: number | null;
	forfeit: boolean;
}

/** One of the file's seasons (tools/volo/lib.mjs toSeason). */
export interface Season {
	id: string;
	sport: string;
	seasonLabel: string | null;
	seasonOrder: number | null;
	startDate: string;
	timezone: string;
	status: string;
	team: { name: string; color: string | null };
	record: {
		wins: number;
		losses: number;
		ties: number;
		pointsFor: number | null;
		pointsAgainst: number | null;
		differential: number | null;
		rank: number | null;
		teams: number;
	};
	seed: number | null;
	champion: boolean;
	games: Game[];
}

export interface Parsed {
	season: Season;
	teamId: string;
	games: { _id: string }[];
}

type Registrant = { leagueByLeague?: Record<string, unknown> | null };

/** The registration's league as Volo sent it, less its standings and
 *  brackets (other teams' rows, already folded into the season's numbers). */
function leagueRaw(r: Registrant, teamId: string) {
	const { standings: _s, tournaments: _t, ...league } = r.leagueByLeague ?? {};
	return JSON.stringify({ ...league, team: teamId });
}

export async function collect(db: DB, deps: Deps, now = Math.floor(Date.now() / 1000)) {
	const auth = await authenticate(deps.fetch, deps.tokens);
	const { registrants } = await graphql<{ registrants: Registrant[] }>(deps.fetch, SEASONS, { userId: auth.userId }, auth.accessToken, [auth.accessToken]);
	const parsed = parseSeasons(registrants) as Parsed[];

	// Natural ids: a league registered twice, or a game listed twice, would
	// collide; say so rather than drop one.
	const ids = new Set<string>();
	for (const id of parsed.flatMap((p) => [p.season.id, ...p.games.map((g) => g._id)])) {
		if (typeof id !== "string" || !id || ids.has(id)) throw new Error(`A missing or repeated Volo id (${String(id)}): not writing.`);
		ids.add(id);
	}

	const results = parsed.reduce((n, p) => n + p.season.games.filter((g) => g.result).length, 0);
	const before = (await db
		.prepare("SELECT (SELECT count(*) FROM volo_seasons) AS seasons, (SELECT count(*) FROM volo_games WHERE result IS NOT NULL) AS results")
		.first<{ seasons: number; results: number }>())!;
	if (parsed.length < before.seasons || results < before.results) {
		throw new Error(`History went down (${before.seasons} seasons, ${before.results} results → ${parsed.length}, ${results}): not writing.`);
	}

	const updated = new Date(now * 1000).toISOString();
	const state: [string, string][] = [["updated", updated]];
	if (auth.username !== null) state.push(["username", auth.username]);
	if (auth.rotated) state.push(["rotated_at", String(now)]);
	const raws = new Map(registrants.map((r) => [(r.leagueByLeague as { _id?: string } | null)?._id, r]));
	const w = await write(db, parsed, (id, teamId) => leagueRaw(raws.get(id)!, teamId), state);
	return { ...w, results, rotated: auth.rotated };
}

/** Replaces both tables with `parsed`, and sets `state`, in one batch. */
export async function write(db: DB, parsed: Parsed[], leagueRawOf: (id: string, teamId: string) => string, state: [string, string][]) {
	const seasons = parsed.map((p, seq) => {
		const s = p.season;
		const r = s.record;
		return [s.id, seq, p.teamId, s.sport, s.seasonLabel, s.seasonOrder, s.startDate, s.timezone, s.status, s.team.name, s.team.color,
			r.wins, r.losses, r.ties, r.pointsFor, r.pointsAgainst, r.differential, r.rank, r.teams, s.seed, s.champion ? 1 : 0, leagueRawOf(s.id, p.teamId)];
	});
	const games = parsed.flatMap((p) =>
		p.season.games.map((g, seq) => {
			const raw = p.games[seq]!;
			return [raw._id, p.season.id, seq, g.startTime, g.opponent, g.opponentRank, g.opponentSeed, g.playoff ? 1 : 0, g.round, g.roundOrder, g.week,
				g.result, g.for, g.against, g.forfeit ? 1 : 0, JSON.stringify(raw)];
		}),
	);
	const cols = (n: number) => Array.from({ length: n }, (_, i) => `json_extract(value, '$[${i}]')`).join(", ");

	await db.batch([
		db.prepare("DELETE FROM volo_games"),
		db.prepare("DELETE FROM volo_seasons"),
		...chunks(seasons).map((c) =>
			db
				.prepare(
					`INSERT INTO volo_seasons (id, seq, team_id, sport, season_label, season_order, start_date, timezone, status, team_name, team_color,
					 wins, losses, ties, points_for, points_against, differential, rank, teams, seed, champion, raw) SELECT ${cols(22)} FROM json_each(?1)`,
				)
				.bind(JSON.stringify(c)),
		),
		...chunks(games).map((c) =>
			db
				.prepare(
					`INSERT INTO volo_games (id, season_id, seq, start_time, opponent, opponent_rank, opponent_seed, playoff, round, round_order, week,
					 result, points_for, points_against, forfeit, raw) SELECT ${cols(16)} FROM json_each(?1)`,
				)
				.bind(JSON.stringify(c)),
		),
		db
			.prepare("INSERT OR REPLACE INTO volo_state (key, value) SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(?1)")
			.bind(JSON.stringify(state)),
	]);
	return { seasons: seasons.length, games: games.length };
}
