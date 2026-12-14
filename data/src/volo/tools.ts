// The Volo tools: narrow reads for the chat and the MCP server. Public, so
// only what volo.json already publishes: sport, season, team, record, and
// each game's day, kick-off, opponent and score. Never `raw` (the league's
// name and deep link name the place). A game with no recorded result says
// so: its result and score are null, never 0–0. Every answer has the same
// keys on an empty DB, with `through` (the Pacific day of the last run) null.

import { localDate } from "@whois/domain/time";
import type { DB } from "../db";
import { wholeNumber } from "../source";
import { GAME_COLUMNS, toGame, type GameRow } from "./read";

/** The game's day where it was played, as the widget shows it. */
const localDay = (iso: string, timeZone: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone });

/** The tools' clock, in seconds, as `collect` and `snapshot` take it. */
export interface Ctx {
	now: number;
}

/** The Pacific day Volo was last read, or null before the first run. */
async function through(db: DB) {
	const r = await db.prepare("SELECT value FROM volo_state WHERE key = 'updated'").first<{ value: string }>();
	return r ? localDate(new Date(r.value)) : null;
}

/** Every season's record, newest first, and the games with a result across all of them. */
export async function voloSeasons(db: DB) {
	const { results } = await db
		.prepare(
			`SELECT s.sport, s.season_label, s.start_date, s.status, s.team_name, s.wins, s.losses, s.ties, s.rank, s.teams, s.seed, s.champion,
			        count(g.id) AS games, count(g.result) AS decided
			 FROM volo_seasons s LEFT JOIN volo_games g ON g.season_id = s.id GROUP BY s.id ORDER BY s.seq DESC`,
		)
		.all<{ sport: string; season_label: string | null; start_date: string; status: string; team_name: string; wins: number; losses: number; ties: number; rank: number | null; teams: number; seed: number | null; champion: number; games: number; decided: number }>();
	const totals = (await db
		.prepare("SELECT count(*) FILTER (WHERE result = 'W') AS wins, count(*) FILTER (WHERE result = 'L') AS losses, count(*) FILTER (WHERE result = 'T') AS ties, count(*) - count(result) AS unscored FROM volo_games")
		.first<{ wins: number; losses: number; ties: number; unscored: number }>())!;
	return {
		through: await through(db),
		seasons: results.map((s) => ({
			season: s.season_label,
			sport: s.sport,
			started: s.start_date.slice(0, 10),
			status: s.status,
			team: s.team_name,
			// The league table's record; null until a game of the season has a result.
			record: s.decided > 0 ? { wins: s.wins, losses: s.losses, ties: s.ties } : null,
			finish: s.rank !== null && s.decided > 0 ? { rank: s.rank, of: s.teams } : null,
			seed: s.seed,
			champion: s.champion === 1,
			games: s.games,
			decided: s.decided,
		})),
		// Counted from games with a recorded result only.
		overall: { wins: totals.wins, losses: totals.losses, ties: totals.ties },
		unscored: totals.unscored,
	};
}

type Row = GameRow & { timezone: string; season_label: string | null; sport: string };

const game = (r: Row) => {
	const g = toGame(r);
	return {
		date: localDay(g.startTime, r.timezone),
		season: r.season_label,
		sport: r.sport,
		opponent: g.opponent,
		playoff: g.playoff,
		...(g.round ? { round: g.round } : {}),
		...(g.week !== null ? { week: g.week } : {}),
		// null: no recorded result (unplayed, unscored or postponed).
		result: g.result,
		score: g.result && g.for !== null && g.against !== null ? `${g.for}–${g.against}` : null,
		...(g.forfeit ? { forfeit: true } : {}),
	};
};

const ROWS = `SELECT ${GAME_COLUMNS.split(", ").map((c) => `g.${c}`).join(", ")}, s.timezone, s.season_label, s.sport FROM volo_games g JOIN volo_seasons s ON s.id = g.season_id`;

/** The latest games already played, newest first: `limit` (default 5, at most 20). */
export async function voloRecent(db: DB, input: { limit?: unknown }, ctx: Ctx) {
	const n = wholeNumber(input.limit, "limit", { max: 20, dflt: 5 });
	const { results } = await db
		.prepare(`${ROWS} WHERE julianday(g.start_time) <= julianday(?1) ORDER BY julianday(g.start_time) DESC, g.seq DESC LIMIT ?2`)
		.bind(new Date(ctx.now * 1000).toISOString(), n)
		.all<Row>();
	return { through: await through(db), games: results.map(game) };
}

/** The next game on the schedule, or null if Volo has none: its day and
 *  kick-off, never its place. */
export async function voloNext(db: DB, ctx: Ctx) {
	const r = await db
		.prepare(`${ROWS} WHERE julianday(g.start_time) > julianday(?1) AND g.result IS NULL ORDER BY julianday(g.start_time), g.seq LIMIT 1`)
		.bind(new Date(ctx.now * 1000).toISOString())
		.first<Row>();
	if (!r) return { through: await through(db), game: null };
	const time = new Date(r.start_time).toLocaleTimeString("en-US", { timeZone: r.timezone, hour: "numeric", minute: "2-digit" }).replace(/\s/g, " ");
	const { result: _r, score: _s, ...rest } = game(r);
	return { through: await through(db), game: { ...rest, time, timezone: r.timezone } };
}
