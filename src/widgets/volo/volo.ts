// Volo league seasons — read at build time (frontmatter runs in Node) from
// volo.json, which the nightly workflow pulls from the Data Worker's Volo
// snapshot (data/src/volo/, Wednesdays and Thursdays).
// Volo.astro consumes the normalized shape returned by getVoloSeasons().
//
// Vite inlines the JSON at build time, so the data is bundled with the page — no
// filesystem read or API call at render time, and no credential shipped to the
// client. See data/src/volo/lib.ts for the shape and
// .github/workflows/nightly.yml for the pipeline.
import { TIME_ZONE } from "@whois/domain/time";
import { finalPlacement, isOver, ordinal, roundShort } from "@whois/domain/volo-rules";
import data from "../../data/volo.json";

// The rules /chat shares (the Data Worker's volo tools): where a season
// ended, its round heads, its name.
export { isOver, nextGameIndex, roundShort, seasonNames } from "@whois/domain/volo-rules";

export type GameResult = "W" | "L" | "T";

export interface VoloGame {
	startTime: string; // ISO instant, UTC
	opponent: string;
	opponentRank: number | null; // where they FINISHED the league
	opponentSeed: number | null; // their playoff seed, if they qualified
	playoff: boolean;
	round: string | null; // "Semifinals" / "Finals" / "Round 1"; null outside playoffs
	roundOrder: number | null; // position of that round within the bracket
	week: number | null; // 1–7 for regular season, null for playoff games
	result: GameResult | null; // null = no result recorded (see below)
	for: number | null;
	against: number | null;
	forfeit: boolean;
}

export interface VoloRecord {
	wins: number;
	losses: number;
	ties: number;
	pointsFor: number | null;
	pointsAgainst: number | null;
	differential: number | null;
	rank: number | null;
	teams: number;
}

export interface VoloSeason {
	id: string;
	sport: string;
	// No venue, city, league name or deep link — see data/src/volo/lib.ts. The
	// data file is public and ships to every visitor alongside kick-off times,
	// so it carries no place.
	startDate: string; // ISO instant, UTC
	timezone: string; // IANA name; the VENUE's zone, not the build machine's
	status: string;
	seasonLabel: string | null; // Volo's own "Summer 2026"
	team: { name: string; color: string | null };
	record: VoloRecord;
	seed: number | null; // playoff seed — ranks QUALIFIERS only, not the league
	champion: boolean;
	games: VoloGame[];
}

const RESULTS = new Set<GameResult>(["W", "L", "T"]);

const str = (v: unknown, fallback = ""): string =>
	typeof v === "string" ? v : fallback;

const int = (v: unknown): number | null => {
	// The null check is load-bearing: Number(null) is 0, and 0 is finite — so
	// without it every absent number in the JSON normalises to zero rather than
	// to nothing. That is how a season with no playoff seed ended up seeded 0th.
	if (v === null || v === undefined || v === "") return null;
	const n = Number(v);
	return Number.isFinite(n) ? n : null;
};

// Defensive normalization: volo.json is generated, but tolerate missing/partial
// fields so a bad data file renders an empty widget rather than throwing the
// build. A season with no games is dropped rather than rendered blank.
function toGame(raw: Record<string, unknown>): VoloGame {
	const result = RESULTS.has(raw.result as GameResult)
		? (raw.result as GameResult)
		: null;
	return {
		startTime: str(raw.startTime),
		opponent: str(raw.opponent, "TBD"),
		opponentRank: int(raw.opponentRank),
		opponentSeed: int(raw.opponentSeed),
		playoff: Boolean(raw.playoff),
		round: typeof raw.round === "string" ? raw.round : null,
		roundOrder: int(raw.roundOrder),
		week: int(raw.week),
		// AN ABSENT SCORE IS NOT A TIE. `result` stays null when Volo recorded no
		// result — not yet played, not yet scored, or postponed — and the row
		// renders as an upcoming fixture rather than as 0–0.
		result,
		for: result ? int(raw.for) : null,
		against: result ? int(raw.against) : null,
		forfeit: Boolean(raw.forfeit),
	};
}

function toSeason(raw: Record<string, unknown>): VoloSeason | null {
	const games = Array.isArray(raw.games)
		? (raw.games as Array<Record<string, unknown>>).map(toGame)
		: [];
	if (!games.length) return null;

	const team = (raw.team ?? {}) as Record<string, unknown>;
	const record = (raw.record ?? {}) as Record<string, unknown>;

	return {
		id: str(raw.id),
		sport: str(raw.sport),
		startDate: str(raw.startDate),
		seasonLabel: typeof raw.seasonLabel === "string" ? raw.seasonLabel : null,
		// Volo runs leagues in several cities and this one's history spans two, so
		// the machine's zone is the wrong assumption — an 03:00Z game is the
		// PREVIOUS evening in Pacific, and formatting it naively shows the wrong day.
		timezone: str(raw.timezone, TIME_ZONE),
		status: str(raw.status),
		team: {
			name: str(team.name),
			color: typeof team.color === "string" ? team.color : null,
		},
		record: {
			wins: int(record.wins) ?? 0,
			losses: int(record.losses) ?? 0,
			ties: int(record.ties) ?? 0,
			pointsFor: int(record.pointsFor),
			pointsAgainst: int(record.pointsAgainst),
			differential: int(record.differential),
			rank: int(record.rank),
			teams: int(record.teams) ?? 0,
		},
		seed: int(raw.seed),
		champion: Boolean(raw.champion),
		games,
	};
}

export function getVoloSeasons(): VoloSeason[] {
	const raw = (data ?? {}) as Record<string, unknown>;
	const seasons = Array.isArray(raw.seasons)
		? (raw.seasons as Array<Record<string, unknown>>)
				.map(toSeason)
				.filter((s): s is VoloSeason => s !== null)
		: [];
	return seasons.sort((a, b) => a.startDate.localeCompare(b.startDate));
}

/**
 * Which season the widget opens on: the most recent one that has started.
 *
 * Deliberately NOT `status === "active"` — two seasons are routinely active at
 * once here (overlapping Tuesday sessions), so "active" does not identify one
 * season. Falls back to the last entry, which is right both for a history that
 * has not begun its newest season and for an empty list.
 */
export function currentSeasonIndex(seasons: VoloSeason[], now = new Date()): number {
	if (!seasons.length) return 0;
	const at = now.toISOString();
	const started = seasons.findLastIndex((s) => s.startDate <= at);
	return started >= 0 ? started : seasons.length - 1;
}

/**
 * "08/18" — a game's date in the venue's zone.
 *
 * Both parts are 2-digit so every date is the same width: the column is set in
 * tabular figures, and "9/1" against "10/22" would leave the dates ragged where
 * every other column down this tile lines up.
 */
export function formatGameDate(startTime: string, timeZone: string): string {
	return fmt(startTime, timeZone, { month: "2-digit", day: "2-digit" });
}

/** "8:00 PM" — a game's start in the venue's zone. */
export function formatGameTime(startTime: string, timeZone: string): string {
	return fmt(startTime, timeZone, { hour: "numeric", minute: "2-digit" });
}

function fmt(
	iso: string,
	timeZone: string,
	options: Intl.DateTimeFormatOptions,
): string {
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return "";
	try {
		return new Intl.DateTimeFormat("en-US", { timeZone, ...options }).format(date);
	} catch {
		// An unknown IANA name throws rather than falling back, and a widget that
		// renders in UTC beats a build that dies over one bad timezone string.
		return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...options }).format(date);
	}
}

/** "5–0", or "3–3–1" when the season has a tie. */
export function formatTally(season: VoloSeason): string {
	const { record } = season;
	const tally = [record.wins, record.losses, ...(record.ties ? [record.ties] : [])];
	// EN DASHES. A record is a span between figures, not a hyphenated compound.
	return tally.join("–");
}

/* ── Derived views ──────────────────────────────────────────────────────────
   Everything below turns the flat season list into the shapes the tile draws.
   Kept here rather than in Volo.astro so the component stays a renderer. */

/**
 * The seasons the tile draws: softball only. The chart is a running RUN
 * differential and volleyball is scored in sets (2–0), which cannot share that
 * scale, so this is the softball card, career record included.
 */
export function softballSeasons(seasons: VoloSeason[]): VoloSeason[] {
	return seasons.filter((season) => season.sport === "Softball");
}

/**
 * "2nd of 8", or null when the season has no placing at all.
 *
 * The placing is where the season ENDED, after the playoffs — not the table
 * position it went into them with. Topping the table and losing the Final is a
 * 2nd-place season, and saying "1st" there claims something that did not
 * happen. A season still running has no final placing, so it falls back to the
 * live table position.
 */
export function formatFinish(season: VoloSeason): string | null {
	const { record } = season;
	const place = finalPlacement(season) ?? record.rank;
	return place && record.teams ? `${ordinal(place)} of ${record.teams}` : null;
}

const MEDALS: Record<number, string> = { 1: "🏆", 2: "🥈", 3: "🥉" };

/** A finished season's podium: a trophy for the title, a medal for 2nd or 3rd. */
export function seasonMedal(season: VoloSeason): string | null {
	const place = finalPlacement(season);
	return place ? (MEDALS[place] ?? null) : null;
}

/** "26" — the season's two-digit year, for the chart's axis. */
export function seasonYear(season: VoloSeason): string {
	return season.startDate.slice(2, 4);
}

/** "Tue 11/17 · 8:00 PM" — when a game is, in the venue's zone. */
export function formatGameWhen(startTime: string, timeZone: string): string {
	const day = fmt(startTime, timeZone, { weekday: "short" });
	return `${day} ${formatGameDate(startTime, timeZone)} · ${formatGameTime(startTime, timeZone)}`;
}

/** The headline: every game played across the given seasons. */
export function careerSummary(seasons: VoloSeason[]) {
	const games = seasons.flatMap((season) => season.games);
	return {
		wins: games.filter((g) => g.result === "W").length,
		losses: games.filter((g) => g.result === "L").length,
		ties: games.filter((g) => g.result === "T").length,
	};
}

/* ── Linescore ──────────────────────────────────────────────────────────── */

export interface LinescoreColumn {
	/** "1"… for the regular season's weeks, the round for a playoff game. */
	label: string;
	/** Null for a bracket the season has not reached yet. */
	game: VoloGame | null;
}

/**
 * A season's linescore columns: every game in order, and while the season is
 * running and has no playoff game yet, a column held for each of the bracket's
 * last two rounds, so the table already shows how far it can go.
 */
export function linescoreColumns(season: VoloSeason): LinescoreColumn[] {
	let week = 0;
	const columns: LinescoreColumn[] = season.games.map((game) => ({
		label: game.playoff ? roundShort(game.round) : String(++week),
		game,
	}));
	if (!isOver(season) && !season.games.some((game) => game.playoff)) {
		columns.push({ label: "SF", game: null }, { label: "F", game: null });
	}
	return columns;
}

/**
 * One season's linescore panel, as data: what Volo.astro renders for the
 * current season and what client.ts builds the others from when picked, so
 * the page ships one season's nodes, not every season's. Plain JSON.
 *
 * A column is its label, its game's result ("next" to come, "pending" for a
 * bracket not reached) and its tooltip; a cell is its text then the bare
 * data-* attributes it carries (data-won, data-playoff, data-next,
 * data-pending).
 */
export interface LinescorePanel {
	index: number;
	name: string;
	live: boolean;
	sum: string;
	columns: Array<{ label: string; result: string; title?: string }>;
	/** Us, then them: one cell per column, then the total. */
	rows: [LinescoreCell[], LinescoreCell[]];
	totals: [number, number];
}
export type LinescoreCell = [text: string, ...attrs: string[]];

export function linescorePanel(season: VoloSeason, index: number, name: string): LinescorePanel {
	const columns = linescoreColumns(season);
	const finish = formatFinish(season);
	const row = (side: "for" | "against"): LinescoreCell[] =>
		columns.map(({ game }): LinescoreCell => {
			if (!game) return ["·", "data-pending"];
			if (!game.result) {
				return [
					side === "for"
						? formatGameDate(game.startTime, season.timezone)
						: formatGameTime(game.startTime, season.timezone).replace(/ ([AP])M$/, (_, m) => m.toLowerCase()),
					"data-next",
				];
			}
			const playoff = game.playoff ? ["data-playoff"] : [];
			/* A forfeit recorded as 0–0 is not a 0–0 game. */
			if (game.forfeit && !game.for && !game.against) return ["FF", ...playoff];
			const mine = game[side] ?? 0;
			const theirs = game[side === "for" ? "against" : "for"] ?? 0;
			return [String(mine), ...(mine > theirs ? ["data-won"] : []), ...playoff];
		});
	const total = (side: "for" | "against") => season.games.reduce((sum, game) => sum + (game[side] ?? 0), 0);
	return {
		index,
		name,
		live: !isOver(season),
		sum: `${formatTally(season)}${finish ? ` · ${finish}` : ""}`,
		columns: columns.map(({ label, game }) => ({
			label,
			result: game ? (game.result ?? "next") : "pending",
			...(game && { title: `vs ${game.opponent}, ${formatGameDate(game.startTime, season.timezone)}` }),
		})),
		rows: [row("for"), row("against")],
		totals: [total("for"), total("against")],
	};
}

/* ── The differential chart ─────────────────────────────────────────────── */

export type DiffMode = "run" | "win";

export interface DiffPoint {
	/** Index into the seasons the chart was drawn from. */
	season: number;
	/** Where the game falls, in seasons (see diffChart()). */
	x: number;
	run: number;
	win: number;
	/** The league's Final: the one game the chart marks. */
	final: boolean;
	result: GameResult;
}

/**
 * The running differential, game by game across every season, in two modes:
 * RUNS (scored minus allowed) and WINS (won minus lost; a tie is level).
 *
 * x is in seasons: every season's band is one unit wide, so a nine-game
 * season with a playoff run and a six-game one are the same size to pick. Its
 * games share the band evenly — each takes a slot and lands at the slot's
 * end — and a season with games still to play keeps one more slot, so the
 * line stops short of the band's edge, where what is next will go.
 */
export function diffChart(seasons: VoloSeason[]): DiffPoint[] {
	const points: DiffPoint[] = [];
	let run = 0;
	let win = 0;
	seasons.forEach((season, i) => {
		const played = season.games.filter((game) => game.result);
		const slots = played.length + (isOver(season) ? 0 : 1);
		played.forEach((game, k) => {
			run += (game.for ?? 0) - (game.against ?? 0);
			win += game.result === "W" ? 1 : game.result === "L" ? -1 : 0;
			points.push({
				season: i,
				x: i + (k + 1) / slots,
				run,
				win,
				final: game.round === "Finals",
				result: game.result as GameResult,
			});
		});
	});
	return points;
}

// The axis steps: runs pile up by the hundred, wins by the ten.
const DIFF_STEP: Record<DiffMode, number> = { run: 100, win: 10 };

/**
 * A mode's axis: from zero (or a round floor, if the line ever dips below it)
 * to a round top, with three labelled rules.
 */
export function diffScale(points: DiffPoint[], mode: DiffMode): { min: number; max: number; ticks: number[] } {
	const step = DIFF_STEP[mode];
	const values = points.map((point) => point[mode]);
	const max = Math.max(step, Math.ceil(Math.max(0, ...values) / step) * step);
	const min = Math.min(0, Math.floor(Math.min(0, ...values) / step) * step);
	const ticks = min < 0 ? [min, 0, max] : [0, max / 2, max];
	return { min, max, ticks };
}

/** "+250", "0", "−20" — an axis label. */
export function formatDiff(value: number): string {
	return value > 0 ? `+${value}` : value < 0 ? `−${-value}` : "0";
}
