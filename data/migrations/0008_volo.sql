-- Volo (data/README.md). Every season the account has played and every game
-- of its team in it, from one Seasons query that answers with the whole
-- history: each run replaces both tables. src/data/volo.json is rebuilt from
-- them field for field (src/volo/read.ts).
--
-- No location, and none of the roster: the query asks for neither
-- (src/volo/lib.ts). `raw` keeps what the query returned for the row, for
-- fields not typed yet; it holds the league's display name and deep link
-- (which name the place and the weekday), so nothing public reads it.

-- PUBLISHED (volo.json), all but `raw`, which is PRIVATE. One row a season:
-- a league the account registered in, keyed by Volo's league id. `seq`
-- is the file's order (start date, then Volo's).
CREATE TABLE volo_seasons (
	id TEXT PRIMARY KEY,
	seq INTEGER NOT NULL,
	team_id TEXT NOT NULL,
	sport TEXT NOT NULL,
	season_label TEXT,
	season_order INTEGER,
	start_date TEXT NOT NULL,
	timezone TEXT NOT NULL,
	status TEXT NOT NULL,
	team_name TEXT NOT NULL,
	team_color TEXT,
	-- The standings row: 0 where Volo has none, as the file has always had it.
	wins INTEGER NOT NULL,
	losses INTEGER NOT NULL,
	ties INTEGER NOT NULL,
	points_for INTEGER,
	points_against INTEGER,
	differential INTEGER,
	rank INTEGER,
	teams INTEGER NOT NULL,
	seed INTEGER,
	champion INTEGER NOT NULL,
	raw TEXT NOT NULL
);

-- PUBLISHED (volo.json), all but `raw`, which is PRIVATE. One row a game,
-- keyed by Volo's game id. A game with no recorded result has result,
-- points_for and points_against NULL: unplayed, unscored or postponed, and
-- never a 0–0.
CREATE TABLE volo_games (
	id TEXT PRIMARY KEY,
	season_id TEXT NOT NULL REFERENCES volo_seasons (id),
	seq INTEGER NOT NULL,
	start_time TEXT NOT NULL,
	opponent TEXT NOT NULL,
	opponent_rank INTEGER,
	opponent_seed INTEGER,
	playoff INTEGER NOT NULL,
	round TEXT,
	round_order INTEGER,
	week INTEGER,
	result TEXT CHECK (result IN ('W', 'L', 'T')),
	points_for INTEGER,
	points_against INTEGER,
	forfeit INTEGER NOT NULL,
	raw TEXT NOT NULL
);
CREATE INDEX volo_games_season ON volo_games (season_id, seq);
CREATE INDEX volo_games_start ON volo_games (start_time);

-- 'updated' (the run's ISO time, the file's `updated`), 'username' and
-- 'rotated_at' (when the refresh token last rotated, unix seconds). Never a
-- token: that lives in KV.
CREATE TABLE volo_state (
	key TEXT PRIMARY KEY,
	value TEXT NOT NULL
);
