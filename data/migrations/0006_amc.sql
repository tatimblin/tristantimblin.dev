-- AMC A-List history (data/README.md). Collected on the homelab runner, not
-- by this Worker: Cinemoo's Cloudflare refuses datacenter IPs, Cloudflare's
-- own included. tools/amc/*.mjs write these over D1's REST API
-- (tools/data/d1.mjs); tools/amc/rows.mjs maps rows to the JSON shapes.

-- PRIVATE. Every showing in Cinemoo's export, oldest first: the whole
-- history, replaced in one batch each run (the export is the whole history
-- too). `raw` is the Cinemoo CSV row as {column: value}: seats, price,
-- auditorium, order numbers. It never leaves D1; the snapshot and the tools
-- read only the typed columns, which are amc.json's fields.
CREATE TABLE amc_orders (
	seq INTEGER PRIMARY KEY,
	name TEXT NOT NULL,
	theatre TEXT,
	iso TEXT NOT NULL,
	start TEXT,
	date TEXT NOT NULL,
	time TEXT,
	day TEXT NOT NULL,
	-- Booked, not yet seen, as of the run that wrote it.
	upcoming INTEGER NOT NULL DEFAULT 0,
	amc_id TEXT,
	poster TEXT,
	raw TEXT
);
CREATE INDEX amc_orders_iso ON amc_orders (iso);

-- PUBLISHED (amc-films.json). One row per film, keyed by filmKey(name).
-- Added to and updated, never deleted, so a hand edit here stays (enrich.mjs
-- and posters.mjs only fill what's missing). A NULL column is a key the
-- entry doesn't have, except tmdb_opt_out: 1 is `"tmdb_poster": null` set by
-- hand (no TMDB lookups). `extra` holds any other hand-set keys, as JSON.
CREATE TABLE amc_films (
	key TEXT PRIMARY KEY,
	title TEXT,
	imdb_id TEXT,
	primary_genre TEXT,
	amc_id TEXT,
	poster TEXT,
	tmdb_id INTEGER,
	tmdb_poster TEXT,
	tmdb_opt_out INTEGER NOT NULL DEFAULT 0,
	tmdb_checked TEXT,
	extra TEXT
);

-- 'updated': when cinemoo.mjs last wrote amc_orders (ISO timestamp).
CREATE TABLE amc_state (
	key TEXT PRIMARY KEY,
	value TEXT NOT NULL
);
