// The snapshot: src/data/volo.json, byte for byte as tools/volo/lib.mjs
// voloFile makes it (tab-indented, a trailing newline), from volo_seasons and
// volo_games. Returned as text so the nightly's pull writes the same bytes
// and its `-I updated` diff still sees a run that changed nothing.

import type { DB } from "../db";
import { voloFile } from "../../../tools/volo/lib.mjs";
import type { Game, Season } from "./collect";

interface SeasonRow {
	id: string;
	sport: string;
	season_label: string | null;
	season_order: number | null;
	start_date: string;
	timezone: string;
	status: string;
	team_name: string;
	team_color: string | null;
	wins: number;
	losses: number;
	ties: number;
	points_for: number | null;
	points_against: number | null;
	differential: number | null;
	rank: number | null;
	teams: number;
	seed: number | null;
	champion: number;
}

export interface GameRow {
	season_id: string;
	start_time: string;
	opponent: string;
	opponent_rank: number | null;
	opponent_seed: number | null;
	playoff: number;
	round: string | null;
	round_order: number | null;
	week: number | null;
	result: Game["result"];
	points_for: number | null;
	points_against: number | null;
	forfeit: number;
}

export const GAME_COLUMNS =
	"season_id, start_time, opponent, opponent_rank, opponent_seed, playoff, round, round_order, week, result, points_for, points_against, forfeit";

export const toGame = (g: GameRow): Game => ({
	startTime: g.start_time,
	opponent: g.opponent,
	opponentRank: g.opponent_rank,
	opponentSeed: g.opponent_seed,
	playoff: g.playoff === 1,
	round: g.round,
	roundOrder: g.round_order,
	week: g.week,
	result: g.result,
	for: g.points_for,
	against: g.points_against,
	forfeit: g.forfeit === 1,
});

export async function seasons(db: DB): Promise<Season[]> {
	const [s, g] = await Promise.all([
		db.prepare("SELECT * FROM volo_seasons ORDER BY seq").all<SeasonRow>(),
		db.prepare(`SELECT ${GAME_COLUMNS} FROM volo_games ORDER BY season_id, seq`).all<GameRow>(),
	]);
	const games = new Map<string, Game[]>();
	for (const row of g.results) games.set(row.season_id, [...(games.get(row.season_id) ?? []), toGame(row)]);
	return s.results.map((r) => ({
		id: r.id,
		sport: r.sport,
		seasonLabel: r.season_label,
		seasonOrder: r.season_order,
		startDate: r.start_date,
		timezone: r.timezone,
		status: r.status,
		team: { name: r.team_name, color: r.team_color },
		record: {
			wins: r.wins,
			losses: r.losses,
			ties: r.ties,
			pointsFor: r.points_for,
			pointsAgainst: r.points_against,
			differential: r.differential,
			rank: r.rank,
			teams: r.teams,
		},
		seed: r.seed,
		champion: r.champion === 1,
		games: games.get(r.id) ?? [],
	}));
}

export async function snapshot(db: DB): Promise<string> {
	const state = new Map(
		(await db.prepare("SELECT key, value FROM volo_state").all<{ key: string; value: string }>()).results.map((r) => [r.key, r.value]),
	);
	return voloFile({ updated: state.get("updated") ?? null, username: state.get("username") ?? null, seasons: await seasons(db) });
}
