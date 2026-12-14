-- GitHub contributions, as the GraphQL API gives them, for the card's
-- snapshot (src/github/summarise.ts summarise(), which holds the privacy
-- rules) and the tools. Private repositories are kept only as an opaque key
-- and a language: never a name, owner or URL (src/github/collect.ts).

-- PUBLISHED (github.json). The contribution calendar: each day's count (private ones included, as
-- the calendar shows them). Kept past the card's two years, for streaks.
CREATE TABLE github_days (
	date TEXT PRIMARY KEY,
	count INTEGER NOT NULL
);

-- PUBLISHED (github.json) for a public repository; a private one is only
-- its opaque key, `private` and language. Every repository with commit days. key is a hash of GitHub's node id;
-- name and url are NULL for a private one (or one of unknown visibility).
CREATE TABLE github_repos (
	key TEXT PRIMARY KEY,
	name TEXT,
	url TEXT,
	private INTEGER NOT NULL,
	lang TEXT,
	color TEXT
);

-- PUBLISHED (github.json), summed. Commits per repository per day (occurred_at: GitHub's local midnight,
-- epoch seconds).
CREATE TABLE github_commits (
	repo TEXT NOT NULL,
	occurred_at INTEGER NOT NULL,
	commits INTEGER NOT NULL,
	PRIMARY KEY (repo, occurred_at)
);

-- PUBLISHED (github.json). Pull requests to PUBLIC repositories only (the viewer's own included,
-- which the snapshot drops); a private one is never stored.
CREATE TABLE github_prs (
	url TEXT PRIMARY KEY,
	repo TEXT NOT NULL,
	owner TEXT NOT NULL,
	number INTEGER NOT NULL,
	occurred_at INTEGER NOT NULL
);

-- PUBLISHED (github.json). The viewer's own public, non-fork repositories
-- and their stars.
CREATE TABLE github_stars (
	name TEXT PRIMARY KEY,
	url TEXT NOT NULL,
	lang TEXT,
	stars INTEGER NOT NULL
);

-- The last run's 'login', 'from' (the earlier window's start) and
-- 'started' (the past year's start), epoch seconds.
CREATE TABLE github_state (
	key TEXT PRIMARY KEY,
	value TEXT NOT NULL
);
