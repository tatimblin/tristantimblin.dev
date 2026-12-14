-- Listening history, rolled up. The source (the Spotify scrobbler, else
-- ListenBrainz) keeps every play; this keeps what the tools answer from
-- (data/README.md). No snapshot: the music tables are PUBLISHED through the
-- tools only.

-- PUBLISHED (the tools). The last 30 days of plays, for "lately" and "on repeat".
CREATE TABLE music_recent (
	listened_at INTEGER NOT NULL,
	artist TEXT NOT NULL,
	track TEXT NOT NULL,
	album TEXT,
	PRIMARY KEY (listened_at, artist, track)
);

-- PUBLISHED (the tools). Play counts by period: 'all', 'YYYY' or 'YYYY-MM' (Pacific time).
-- kind is 'artist', 'track' or 'album'. Closed months keep their top 25,
-- closed years their top 50; 'all' keeps every artist and the top 500
-- tracks and albums.
CREATE TABLE music_counts (
	period TEXT NOT NULL,
	kind TEXT NOT NULL,
	key TEXT NOT NULL,
	name TEXT NOT NULL,
	artist TEXT,
	plays INTEGER NOT NULL,
	first_at INTEGER NOT NULL,
	last_at INTEGER NOT NULL,
	PRIMARY KEY (period, kind, key)
);
CREATE INDEX music_counts_rank ON music_counts (period, kind, plays DESC);

-- PUBLISHED (the tools). One row a month: plays and distinct artists.
CREATE TABLE music_months (
	month TEXT PRIMARY KEY,
	plays INTEGER NOT NULL,
	artists INTEGER NOT NULL DEFAULT 0
);

-- PUBLISHED (the tools). All-time plays by weekday (0 = Sunday) and hour, Pacific time.
CREATE TABLE music_hours (
	dow INTEGER NOT NULL,
	hour INTEGER NOT NULL,
	plays INTEGER NOT NULL,
	PRIMARY KEY (dow, hour)
);

-- The collector's state: 'cursor' (the newest listened_at counted),
-- 'counted' (listens counted), 'rebuilding' ('1' while re-aggregating).
CREATE TABLE music_state (
	key TEXT PRIMARY KEY,
	value TEXT NOT NULL
);

-- PUBLISHED (the status tools show a source's last run, its error
-- included). Every source's runs, for "is it stale".
CREATE TABLE runs (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	source TEXT NOT NULL,
	started_at INTEGER NOT NULL,
	finished_at INTEGER,
	ok INTEGER,
	rows INTEGER,
	error TEXT
);
