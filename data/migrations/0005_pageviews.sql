-- GoatCounter's daily visitors (data/README.md). The metric is visitors, not
-- views: GoatCounter keeps no raw pageview count (src/pageviews/api.ts).

-- PUBLISHED (pageviews.json). Site-wide visitors per day, from /stats/total. Not the sum of the paths:
-- one visitor reading two pages is one here and one on each path.
CREATE TABLE pageviews_days (
	date TEXT PRIMARY KEY,
	visitors INTEGER NOT NULL
);

-- PUBLISHED (the tools; pageviews.json keeps only the posts and demos). Visitors
-- per day per page, every page GoatCounter counted (paths normalised, events
-- dropped, zero days left out). Which pages the site shows is decided by the
-- nightly pull from src/content (forSite, packages/domain/src/pageviews.ts).
CREATE TABLE pageviews_paths (
	date TEXT NOT NULL,
	path TEXT NOT NULL,
	visitors INTEGER NOT NULL,
	PRIMARY KEY (date, path)
);
CREATE INDEX pageviews_paths_path ON pageviews_paths (path, date);

-- 'updated' (the last whole day read) and 'code' (the GoatCounter site).
CREATE TABLE pageviews_state (
	key TEXT PRIMARY KEY,
	value TEXT NOT NULL
);
