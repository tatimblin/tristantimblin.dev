/**
 * Volo's queries and the rules that turn their answer into src/data/volo.json,
 * for the Data Worker (data/src/volo/), which collects Volo on Cloudflare.
 * Pure: nothing read or written; api.ts, collect.ts and read.ts use it.
 *
 * Volo publishes no API. The player dashboard runs on an ordinary Hasura
 * endpoint with introspection left on, which is what this queries. That is the
 * risk: it is undocumented and unversioned, so a field can vanish between runs.
 * When it does, the fix is to re-introspect rather than to guess — the
 * volo-sports skill's `volo.py introspect --refresh --type games` does it.
 *
 * ONLY THIS ACCOUNT'S OWN DATA, AND NONE OF THE ROSTER. The query (SEASONS)
 * reaches for leagues, teams, scores and fixtures. It deliberately does not
 * touch registrant names, emails, phone numbers or RSVPs: those belong to
 * teammates who did not ask to be published on someone else's home page.
 * Opponent TEAM names are league-public and are the only other-party data
 * stored. Read-only: the schema exposes mutations that RSVP, register and pay,
 * and nothing here fires them.
 *
 * NOR ANY LOCATION. The file carries no venue, city, league name or deep link.
 * It is public and shipped to every visitor, and it already lists kick-off
 * times — adding a place would publish a recurring answer to where its owner
 * physically is on a given evening. See toSeason().
 *
 * AN EMPTY SCORE IS NOT A TIE. A game with no game_scores rows has no recorded
 * result — not yet played, not yet scored, or postponed. Those are written with
 * null scores and render as upcoming fixtures, never as 0–0.
 */

export const ENDPOINT = "https://www.volosports.com/hapi/v1/graphql";

// volosports.com sits behind Cloudflare, which rejects a non-browser client with
// a 403 BEFORE the request reaches Hasura — so a 403 here means the User-Agent
// was refused, not that the token is bad. Real auth failures arrive as HTTP 200
// with a GraphQL `errors` array.
export const UA =
	"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 " +
	"(KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36";

// Leagues that are not league play. The account has one "Free Beer Party" event
// registration, which has a fixture and no opponent and no score.
const EXCLUDED_SPORTS = new Set(["Event"]);

/**
 * Trades the long-lived refresh token for a ~12h access token (`token`).
 *
 * THE REFRESH TOKEN ROTATES: the answer carries a new one, and once it differs
 * from the one sent the old one may stop working. Whoever sends it must keep
 * the new one: the Data Worker writes it to KV before anything else.
 */
export const REFRESH = `
mutation WebRefresh($t: String!) {
	webRefresh(actionsAuthWebRefreshInput: {webAuthRefreshToken: $t}) {
		_id
		username
		token
		web_auth_refresh_token
	}
}`;

/**
 * Every registration, its league, its team, the standings table, and every
 * fixture that team has — in one call.
 *
 * Hasura names foreign keys `<field>By<Field>`: `league` is a uuid column and
 * `leagueByLeague` is the joined row. Mixing them up is the commonest way to
 * get a confusing validation error out of this endpoint.
 */
export const SEASONS = `
query Seasons($userId: uuid!) {
	registrants(where: {userByUser: {_id: {_eq: $userId}}}) {
		leagueByLeague {
			_id
			display_name
			name
			status
			start_date
			timezone
			deep_link
			seasonBySeason { name order }
			sportBySport { name }
			standings {
				team
				wins
				losses
				ties
				points_for
				points_against
				points_differential
				# Presence of ANY game is how a real team is told from a standings
				# placeholder — see realStandings() below.
				teamByTeam { game_teams(limit: 1) { _id } }
			}
			tournaments {
				# Both are LIST relationships, despite reading like single objects.
				winner { _id }
				participants { seed team { _id } }
			}
		}
		teams {
			_id
			name
			color_hex
			game_teams {
				gameByGame {
					_id
					start_time
					is_tournament
					winner
					forfeitter
					# Populated for every REGULAR-season game and null for every
					# playoff game, which makes it a reliable split as well as a
					# week index. Every season runs exactly 6 weeks.
					weekByWeek { week_num }
					tournament_match { round { name order } }
					teams { teamByTeam { _id name color_hex } }
					scores { team score forfeit }
				}
			}
		}
	}
}`;

// ── The Seasons query's answer, as far as the rules below read it ──────────

interface Standing {
	team: string;
	wins?: number | null;
	losses?: number | null;
	ties?: number | null;
	points_for?: number | null;
	points_against?: number | null;
	points_differential?: number | null;
	teamByTeam?: { game_teams?: { _id: string }[] | null } | null;
}

interface League {
	_id: string;
	display_name?: string | null;
	name?: string | null;
	status?: string | null;
	start_date: string;
	timezone?: string | null;
	deep_link?: string | null;
	seasonBySeason?: { name?: string | null; order?: number | null } | null;
	sportBySport?: { name?: string | null } | null;
	standings?: Standing[] | null;
	tournaments?: { winner?: { _id: string }[] | null; participants?: { seed: number | null; team?: { _id?: string | null } | null }[] | null }[] | null;
}

interface GameTeam {
	_id: string;
	name?: string | null;
	color_hex?: string | null;
}

export interface RawGame {
	_id: string;
	start_time: string;
	is_tournament?: boolean | null;
	winner?: string | null;
	forfeitter?: string | null;
	weekByWeek?: { week_num?: number | null } | null;
	tournament_match?: { round?: { name?: string | null; order?: number | null } | null } | null;
	teams?: { teamByTeam?: GameTeam | null }[] | null;
	scores?: { team: string; score: number; forfeit?: boolean | null }[] | null;
}

interface Team extends GameTeam {
	game_teams?: { gameByGame?: RawGame | null }[] | null;
}

export interface Registrant {
	leagueByLeague?: League | null;
	teams?: (Team | null)[] | null;
}

// ── The file's shape ───────────────────────────────────────────────────────

/** One of the file's games (toGame). */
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

/** One of the file's seasons (toSeason). */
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

/** A season with its team's Volo id and its games' raw rows, in file order. */
export interface Parsed {
	season: Season;
	teamId: string;
	games: { _id: string }[];
}

/**
 * Standings rows that are actually teams.
 *
 * Volo's standings include roster placeholders — a row literally called
 * "PlaceHolder" in Fall 2023 and "Bye Week" in Spring 2024 — which inflate the
 * league size and make a finish read as "1st of 10" when it was 1st of 9.
 * Filter on HAVING PLAYED A GAME, never on the name: Fall 2025 contains a real
 * team genuinely called "Team: No Game Today" with a 3–3 record.
 */
function realStandings(standings: Standing[] | null | undefined): Standing[] {
	return (standings ?? []).filter((row) => row.teamByTeam?.game_teams?.length);
}

/** Wins first, point differential as the tiebreak. */
const byFinish = (a: Standing, b: Standing) =>
	(b.wins ?? 0) - (a.wins ?? 0) || (b.points_differential ?? 0) - (a.points_differential ?? 0);

/** Rank within the league. */
function rankOf(standings: Standing[], teamId: string) {
	const table = [...standings].sort(byFinish);
	const index = table.findIndex((row) => row.team === teamId);
	return { rank: index < 0 ? null : index + 1, teams: table.length };
}

/** The team's games in kick-off order: the order the file lists them in. */
function sortedGames(team: Team): RawGame[] {
	return (team.game_teams ?? [])
		.map((gt) => gt.gameByGame)
		.filter((g): g is RawGame => Boolean(g))
		.sort((a, b) => a.start_time.localeCompare(b.start_time));
}

function toGame(game: RawGame, teamId: string, rankByTeam: Map<string, number>, seedByTeam: Map<string, number | null>): Game {
	const opponent = (game.teams ?? [])
		.map((t) => t.teamByTeam)
		.find((t) => t && t._id !== teamId);

	const mine = (game.scores ?? []).find((s) => s.team === teamId);
	const theirs = (game.scores ?? []).find((s) => s.team !== teamId);
	const scored = mine && theirs ? { mine, theirs } : null;

	// games.winner is the outcome Volo itself recorded, so it is preferred over
	// comparing the two numbers — it is also the only thing that decides a
	// forfeit, where the scores can be equal or absent.
	let result: Game["result"] = null;
	if (scored) {
		result =
			game.winner === teamId ? "W"
			: game.winner ? "L"
			: scored.mine.score > scored.theirs.score ? "W"
			: scored.mine.score < scored.theirs.score ? "L"
			: "T";
	}

	return {
		startTime: game.start_time,
		opponent: opponent?.name?.trim() || "TBD",
		// Where the opponent FINISHED, which is not where they stood on the night
		// — the widget labels it as a final placing rather than a live one.
		opponentRank: (opponent ? rankByTeam.get(opponent._id) : undefined) ?? null,
		// The playoff seed, which IS accurate at the moment a bracket game was
		// played. Only qualifiers have one.
		opponentSeed: (opponent ? seedByTeam.get(opponent._id) : undefined) ?? null,
		playoff: Boolean(game.is_tournament),
		// "Semifinals" / "Finals" / "Round 1" — the widget shows this in place of
		// the margin bar, so a playoff game stops rendering like a week-3 fixture.
		round: game.tournament_match?.round?.name ?? null,
		roundOrder: game.tournament_match?.round?.order ?? null,
		week: game.weekByWeek?.week_num ?? null,
		result,
		for: scored ? scored.mine.score : null,
		against: scored ? scored.theirs.score : null,
		forfeit: Boolean(game.forfeitter) || Boolean(mine?.forfeit) || Boolean(theirs?.forfeit),
	};
}

function toSeason(registrant: Registrant): Season | null {
	const league = registrant.leagueByLeague;
	const team = (registrant.teams ?? []).find((t) => t?._id);
	if (!league || !team) return null;
	if (EXCLUDED_SPORTS.has(league.sportBySport?.name ?? "")) return null;

	const standings = realStandings(league.standings);

	// Everyone's final placing, and everyone's seed, keyed by team — so each game
	// can name the opponent's standing without a second pass over the league.
	const ordered = [...standings].sort(byFinish);
	const rankByTeam = new Map(ordered.map((row, i) => [row.team, i + 1]));
	const seedByTeam = new Map<string, number | null>();
	for (const tournament of league.tournaments ?? []) {
		for (const entry of tournament.participants ?? []) {
			if (entry.team?._id) seedByTeam.set(entry.team._id, entry.seed);
		}
	}

	const games = sortedGames(team).map((game) => toGame(game, team._id, rankByTeam, seedByTeam));
	if (!games.length) return null;

	const standing = standings.find((row) => row.team === team._id);
	const { rank, teams } = rankOf(standings, team._id);
	const seed = seedByTeam.get(team._id) ?? null;

	// `winner` is a LIST relationship even though it reads like a single object.
	let champion = false;
	for (const tournament of league.tournaments ?? []) {
		for (const winner of tournament.winner ?? []) {
			if (winner._id === team._id) champion = true;
		}
	}

	return {
		id: league._id,
		sport: league.sportBySport?.name ?? "",
		// NO VENUE, CITY, LEAGUE NAME OR DEEP LINK — deliberately.
		//
		// This file is committed to a public repository and inlined into the page
		// every visitor downloads. Together with the kick-off times it already
		// carries, any of those four would publish a standing answer to "where is
		// this person, every Tuesday at eight": the venue names the field, the
		// league's display name carries the weekday AND the neighbourhood, and
		// the deep link resolves to a page with the whole schedule on it.
		//
		// The sport stays. It says what the season is without saying where.
		seasonLabel: league.seasonBySeason?.name ?? null,
		seasonOrder: league.seasonBySeason?.order ?? null,
		startDate: league.start_date,
		// Coarse by nature (a whole US region) and load-bearing: kick-off times
		// are UTC and format to the wrong DAY without it.
		timezone: league.timezone || "America/Los_Angeles",
		status: league.status ?? "",
		team: { name: team.name?.trim() || "", color: team.color_hex ?? null },
		record: {
			wins: standing?.wins ?? 0,
			losses: standing?.losses ?? 0,
			ties: standing?.ties ?? 0,
			pointsFor: standing?.points_for ?? null,
			pointsAgainst: standing?.points_against ?? null,
			differential: standing?.points_differential ?? null,
			rank,
			teams,
		},
		// NOT interchangeable with `rank`. The seed ranks only the teams that
		// QUALIFIED (4 of 8 in recent seasons), so "seed 4" and "4th of 8" are
		// different measurements and the header must keep using rank.
		seed,
		champion,
		games,
	};
}

/**
 * The file's seasons with each one's games' Volo ids and raw rows, in file
 * order, from the Seasons query's `registrants`. Throws, writing nothing, on
 * the two stale-auth guards the nightly always had.
 */
export function parseSeasons(registrants: Registrant[] | null | undefined): Parsed[] {
	if (!registrants?.length) {
		throw new Error("No registrations came back for this account — auth or permissions likely broken. Not writing.");
	}
	const parsed: Parsed[] = [];
	for (const registrant of registrants) {
		const season = toSeason(registrant);
		if (!season) continue;
		// toSeason found this team, or it returned null.
		const team = registrant.teams!.find((t) => t?._id)!;
		parsed.push({ season, teamId: team._id, games: sortedGames(team) });
	}
	parsed.sort((a, b) => a.season.startDate.localeCompare(b.season.startDate));

	// STALE-AUTH GUARD. Scores are PLAYER-only: a token that authenticates but
	// resolves to the wrong role returns the fixtures with every score empty,
	// which would quietly commit a widget of blank seasons. A real account with
	// years of history always has at least one recorded result.
	if (!parsed.some((p) => p.season.games.some((g) => g.result))) {
		throw new Error("No season has a single recorded result — the PLAYER role is probably not being applied. Not writing.");
	}
	return parsed;
}

/** src/data/volo.json, byte for byte, as the nightly commits it. */
export const voloFile = ({ updated, username, seasons }: { updated: string | null; username: string | null; seasons: Season[] }) =>
	`${JSON.stringify({ updated, username, seasons }, null, "\t")}\n`;
