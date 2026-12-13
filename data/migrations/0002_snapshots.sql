-- Each source's widget JSON, in the shape of its src/data file, rebuilt
-- after every successful run. Served at GET /v1/snapshot/<source> for the
-- site build, so it holds only what the site already publishes.
CREATE TABLE snapshots (
	source TEXT PRIMARY KEY,
	json TEXT NOT NULL,
	hash TEXT NOT NULL,
	built_at INTEGER NOT NULL
);
