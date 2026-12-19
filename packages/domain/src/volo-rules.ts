// Volo's pure rules: what the homepage's Volo tile (src/2026/widgets/volo/volo.ts)
// and the Data Worker's tools (data/src/volo/tools.ts) both say about a
// season, so the tile and /chat agree. No zod (the homepage imports this);
// the tools' answer schemas are ./volo.ts.
//
// Types are structural: the tile's VoloSeason and the Data Worker's Season
// both fit.

export type GameResult = "W" | "L" | "T";

export interface RuleGame {
	playoff: boolean;
	/** "Semifinals" / "Finals" / "Round 1"; null outside playoffs. */
	round: string | null;
	/** That round's position within the bracket. */
	roundOrder: number | null;
	/** Null: no result recorded (unplayed, unscored or postponed). */
	result: GameResult | null;
	for: number | null;
	against: number | null;
}

export interface RuleSeason {
	champion: boolean;
	/** The league table's regular-season rank. */
	record: { rank: number | null };
	/** In the order they were played. */
	games: RuleGame[];
}

/** The first game with no result yet, or -1 once the season is over. */
export function nextGameIndex(season: Pick<RuleSeason, "games">): number {
	return season.games.findIndex((game) => !game.result);
}

/** Every game has a result: the finish is a fact. */
export function isOver(season: Pick<RuleSeason, "games">): boolean {
	return nextGameIndex(season) < 0;
}

/**
 * Where a season actually ENDED, after the playoffs — not where the team
 * finished the regular season.
 *
 * The two are very different here: the table was topped four times and only one
 * of those became a title, because three ended in a bracket loss (twice in the
 * Final). A chart of regular-season rank therefore draws four peaks at "1st"
 * and claims four championships.
 *
 * Derived entirely from the games, no extra API surface. Single elimination, so
 * the round a team lost in fixes its finishing band: losing the Final is 2nd,
 * the Semifinal is joint 3rd, the round before that joint 5th — 2^depth + 1.
 * Depth needs the Final's round order, which a team knocked out early never
 * played; every playoff season in this account includes a Semifinal, and the
 * Final is always exactly one round after it, so that anchors it.
 *
 * Returns null while a season is still running — an unplayed fixture means the
 * finish is not a fact yet.
 */
export function finalPlacement(season: RuleSeason): number | null {
	if (!isOver(season)) return null;
	if (season.champion) return 1;

	const playoffs = season.games.filter((game) => game.playoff);
	// Missed the bracket: the regular-season table is the final word.
	if (!playoffs.length) return season.record.rank;

	const semi = playoffs.find((game) => game.round === "Semifinals");
	const final = playoffs.find((game) => game.round === "Finals");
	const finalOrder = final?.roundOrder ?? (semi?.roundOrder != null ? semi.roundOrder + 1 : null);

	const exit = playoffs[playoffs.length - 1];
	if (finalOrder === null || exit?.roundOrder == null) return season.record.rank;

	const depth = Math.max(0, finalOrder - exit.roundOrder);
	return 2 ** depth + 1;
}

/** Where the season stands: its final placing once it's over, else the live
 *  table position (null when it has neither). */
export function placing(season: RuleSeason): { place: number; final: boolean } | null {
	const final = finalPlacement(season);
	if (final !== null) return { place: final, final: true };
	return season.record.rank !== null ? { place: season.record.rank, final: false } : null;
}

const ORDINALS = ["th", "st", "nd", "rd"];

/** 1 → "1st", 2 → "2nd", 11 → "11th". */
export function ordinal(n: number): string {
	const rem100 = n % 100;
	const rem10 = n % 10;
	const suffix = rem100 >= 11 && rem100 <= 13 ? "th" : (ORDINALS[rem10] ?? "th");
	return `${n}${suffix}`;
}

/** "Semifinals" → "SF", "Finals" → "F", "Round 2" → "R2": a column's head. */
export function roundShort(round: string | null): string {
	if (round === "Finals") return "F";
	if (round === "Semifinals") return "SF";
	if (round === "Quarterfinals") return "QF";
	const n = round?.match(/\d+/);
	return n ? `R${n[0]}` : "P";
}

/** Runs scored and allowed over the games with a result, and the
 *  difference. A forfeit recorded 0–0 adds nothing. */
export function runsOf(games: Pick<RuleGame, "result" | "for" | "against">[]): { for: number; against: number; diff: number } {
	let scored = 0;
	let allowed = 0;
	for (const game of games) {
		if (!game.result) continue;
		scored += game.for ?? 0;
		allowed += game.against ?? 0;
	}
	return { for: scored, against: allowed, diff: scored - allowed };
}

/** What a season is called: Volo's label, else its start month ("Aug 2026"). */
interface Named {
	seasonLabel: string | null;
	/** ISO instant, UTC. */
	startDate: string;
	/** IANA name: the venue's zone. */
	timezone: string;
}

function seasonName(season: Named): string {
	if (season.seasonLabel) return season.seasonLabel;
	const date = new Date(season.startDate);
	if (Number.isNaN(date.getTime())) return "";
	const opts: Intl.DateTimeFormatOptions = { month: "short", year: "numeric" };
	try {
		return new Intl.DateTimeFormat("en-US", { timeZone: season.timezone, ...opts }).format(date);
	} catch {
		return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...opts }).format(date);
	}
}

const SPLITS: Record<number, string[]> = { 2: ["Early", "Late"], 3: ["Early", "Mid", "Late"] };

/**
 * Every season's name, told apart where Volo gives two the same label: two
 * leagues in one summer are "Early Summer 2025" and "Late Summer 2025" (by
 * start date; pass the list oldest first), a third adds "Mid", and past that
 * they are numbered.
 */
export function seasonNames(seasons: Named[]): string[] {
	const names = seasons.map(seasonName);
	return names.map((name, i) => {
		const same = names.flatMap((other, j) => (other === name ? [j] : []));
		if (same.length < 2) return name;
		const at = same.indexOf(i);
		const split = SPLITS[same.length];
		return split ? `${split[at]} ${name}` : `${name} ${at + 1}`;
	});
}
