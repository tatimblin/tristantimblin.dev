-- Bay Wheels (data/README.md). The account's lifetime totals, read once a
-- day, are the only thing the API is known to answer with.

-- PUBLISHED (bike-stats.csv). One row a day (UTC): the LIFETIME totals as of that day's read, not the
-- day's riding (the difference between two rows is). The site's
-- src/data/bike-stats.csv, row for row: distance in miles, duration in
-- seconds, both as the API gives them.
CREATE TABLE bike_daily (
	date TEXT PRIMARY KEY,
	rides INTEGER NOT NULL,
	distance REAL NOT NULL,
	duration INTEGER NOT NULL
);

-- PRIVATE: one row a ride. Its stations reveal home and work, so they stay
-- in `raw` and nothing public reads them. Empty for now: `member.rideHistory`
-- exists but its fields are unknown (introspection is off), so the typed
-- columns are a guess at what a ride carries, and `raw` keeps the rest.
CREATE TABLE bike_rides (
	id TEXT PRIMARY KEY,
	started_at INTEGER NOT NULL,
	ended_at INTEGER,
	duration INTEGER,
	distance REAL,
	bike_type TEXT,
	cost_cents INTEGER,
	raw TEXT NOT NULL
);
CREATE INDEX bike_rides_started ON bike_rides (started_at);

-- 'updated' (the last day read), 'rotated_at' (when the refresh token last
-- rotated, unix seconds) and 'expires_in' (the access token's lifetime: under
-- an hour is the degraded grant). Never a token: those live in KV.
CREATE TABLE bike_state (
	key TEXT PRIMARY KEY,
	value TEXT NOT NULL
);
