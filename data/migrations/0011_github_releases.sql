-- PUBLISHED. His own PUBLIC repositories' GitHub releases, from the daily
-- run (the viewer's public repositories, src/github/api.ts) and the release
-- webhook (src/github/index.ts). A private repository's never is: both paths
-- check visibility first. One row per repository per day (Pacific): a
-- repository that tags several crates at once (sonos-sdk-v0.15.2 and
-- sonos-api-v0.15.2) keeps the tag named for itself (src/github/releases.ts).
-- repo: owner/name; published_at: epoch seconds; lang: the repository's
-- main language, when GitHub names one.
CREATE TABLE github_releases (
	repo TEXT NOT NULL,
	day TEXT NOT NULL,
	tag TEXT NOT NULL,
	name TEXT,
	url TEXT NOT NULL,
	published_at INTEGER NOT NULL,
	lang TEXT,
	PRIMARY KEY (repo, day)
);

CREATE INDEX github_releases_published ON github_releases (published_at);
