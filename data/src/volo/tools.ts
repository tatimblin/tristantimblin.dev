// The Volo tools: narrow reads for the chat and the MCP server. Public, so
// only what volo.json already publishes: sport, season, team, record, and
// each game's day, kick-off, opponent and score. Never `raw` (the league's
// name and deep link name the place), and never a venue. A game with no
// recorded result says so: its result and score are null, never 0–0. Every
// answer has the same keys on an empty DB, with `through` (the Pacific day
// of the last run) null.
//
// Each takes `sport` ("all", the default, "softball" or "volleyball"): /chat
// asks for softball only, as the homepage's tile shows it. A season's
// `finish` is where it ENDED, after the playoffs (finalPlacement in
// @whois/domain/volo-rules, the tile's own rule), not the league table's
// regular-season rank.

import { localDate } from "@whois/domain/time";
import { VOLO_SPORTS } from "@whois/domain/volo";
import { finalPlacement, placing, runsOf, seasonNames } from "@whois/domain/volo-rules";
import type { DB } from "../db";
import { type Ctx, type Input, enumOf, wholeNumber } from "../source";
import type { Game } from "./lib";
import { GAME_COLUMNS, seasons as allSeasons, toGame, type GameRow } from "./read";

const sportOf = (input: Input) => enumOf(input.sport, "sport", VOLO_SPORTS, "all");

/** The game's day where it was played, as the widget shows it. */
const localDay = (iso: string, timeZone: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone });

/** The Pacific day Volo was last read, or null before the first run. */
async function through(db: DB) {
	const r = await db.prepare("SELECT value FROM volo_state WHERE key = 'updated'").first<{ value: string }>();
	return r ? localDate(new Date(r.value)) : null;
}

const score = (g: Game) => (g.result && g.for !== null && g.against !== null ? `${g.for}–${g.against}` : null);

/** One of a season's games: its day, opponent and round, its result and
 *  runs (null with no result), and `running`, the run differential over
 *  every game of the sport so far, this one included. */
const scheduled = (g: Game, timeZone: string, running: number | null) => ({
	date: localDay(g.startTime, timeZone),
	opponent: g.opponent,
	playoff: g.playoff,
	...(g.round ? { round: g.round } : {}),
	...(g.week !== null ? { week: g.week } : {}),
	result: g.result,
	score: score(g),
	for: g.result ? (g.for ?? 0) : null,
	against: g.result ? (g.against ?? 0) : null,
	running,
	...(g.forfeit ? { forfeit: true } : {}),
});

/** Every season's record, finish, runs and games, newest first, and the
 *  totals over the games with a result. */
export async function voloSeasons(db: DB, input: Input = {}) {
	const sport = sportOf(input);
	// Oldest first: the running differential and the names count from the start.
	const all = (await allSeasons(db)).filter((s) => sport === "all" || s.sport.toLowerCase() === sport);
	const named = all.filter((s) => s.games.length);
	const names = new Map(seasonNames(named).map((name, i) => [named[i]!, name]));
	let running = 0;
	const seasons = all.map((s) => {
		const decided = s.games.filter((g) => g.result).length;
		const where = decided ? placing(s) : null;
		const ended = finalPlacement(s);
		const schedule = s.games.map((g) => {
			if (g.result) running += (g.for ?? 0) - (g.against ?? 0);
			return scheduled(g, s.timezone, g.result ? running : null);
		});
		return {
			// Told apart where Volo gives two the same label ("Early Summer 2025").
			name: names.get(s) ?? seasonNames([s])[0]!,
			season: s.seasonLabel,
			sport: s.sport,
			started: s.startDate.slice(0, 10),
			status: s.status,
			team: s.team.name,
			// The league table's record; null until a game of the season has a result.
			record: decided ? { wins: s.record.wins, losses: s.record.losses, ties: s.record.ties } : null,
			// Where it ended after the playoffs (`final`), else the live table position.
			finish: where && s.record.teams ? { place: where.place, of: s.record.teams, final: where.final } : null,
			// The table's regular-season rank, when the finish differs from it.
			...(ended !== null && decided && s.record.rank !== null && s.record.rank !== ended ? { tableRank: s.record.rank } : {}),
			seed: s.seed,
			champion: s.champion,
			games: s.games.length,
			decided,
			// Over every game with a result, playoffs included.
			runs: decided ? runsOf(s.games) : null,
			schedule,
		};
	});
	const games = all.flatMap((s) => s.games);
	const count = (r: Game["result"]) => games.filter((g) => g.result === r).length;
	return {
		through: await through(db),
		sport,
		seasons: seasons.reverse(),
		// Counted from games with a recorded result only.
		overall: { wins: count("W"), losses: count("L"), ties: count("T"), runs: runsOf(games) },
		unscored: games.filter((g) => !g.result).length,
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
		score: score(g),
		...(g.forfeit ? { forfeit: true } : {}),
	};
};

const ROWS = `SELECT ${GAME_COLUMNS.split(", ").map((c) => `g.${c}`).join(", ")}, s.timezone, s.season_label, s.sport FROM volo_games g JOIN volo_seasons s ON s.id = g.season_id`;
/** The sport filter, on bind slot `?n`. */
const bySport = (n: number) => `(?${n} = 'all' OR lower(s.sport) = ?${n})`;

/** The latest games already played, newest first: `limit` (default 5, at most 20). */
export async function voloRecent(db: DB, input: { limit?: unknown; sport?: unknown }, ctx: Ctx) {
	const n = wholeNumber(input.limit, "limit", { max: 20, dflt: 5 });
	const { results } = await db
		.prepare(`${ROWS} WHERE julianday(g.start_time) <= julianday(?1) AND ${bySport(3)} ORDER BY julianday(g.start_time) DESC, g.seq DESC LIMIT ?2`)
		.bind(new Date(ctx.now * 1000).toISOString(), n, sportOf(input))
		.all<Row>();
	return { through: await through(db), games: results.map(game) };
}

/** The next game on the schedule, or null if Volo has none: its day and
 *  kick-off, never its place. */
export async function voloNext(db: DB, input: { sport?: unknown }, ctx: Ctx) {
	const r = await db
		.prepare(`${ROWS} WHERE julianday(g.start_time) > julianday(?1) AND g.result IS NULL AND ${bySport(2)} ORDER BY julianday(g.start_time), g.seq LIMIT 1`)
		.bind(new Date(ctx.now * 1000).toISOString(), sportOf(input))
		.first<Row>();
	if (!r) return { through: await through(db), game: null };
	const time = new Date(r.start_time).toLocaleTimeString("en-US", { timeZone: r.timezone, hour: "numeric", minute: "2-digit" }).replace(/\s/g, " ");
	const { result: _r, score: _s, ...rest } = game(r);
	return { through: await through(db), game: { ...rest, time, timezone: r.timezone } };
}
