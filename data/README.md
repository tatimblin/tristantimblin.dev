# Data Worker

Scheduled jobs that write one D1 database (`tristantimblin-data`), and the
narrow tools that read it. It's the only Worker bound to D1: the /ask Worker
and the MCP server call its tools over a service binding (RPC) and never see
SQL. Music is the first source; the GitHub Actions data jobs move here one
at a time.

## Music

Spotify plays reach ListenBrainz (listenbrainz.org/user/tristimb) through
its Spotify connection. Every hour at :07 the Worker counts the new ones
(`src/music/collect.ts`).

ListenBrainz keeps every play, so D1 keeps only what the chat answers from
(`migrations/0001_music.sql`):

- `music_recent`: the last 30 days of plays.
- `music_counts`: plays per artist, track and album, all time, by year and
  by month (Pacific time). Closed months keep their top 25, closed years
  their top 50; all time keeps every artist and the top 500 tracks and
  albums.
- `music_months`: plays and distinct artists per month.
- `music_hours`: plays by weekday and hour.

When ListenBrainz holds more listens than were counted (history imported
later), the next run clears the tables and counts everything again, up to
60,000 listens a run. A new stat means a new table and a rebuild:
`DELETE FROM music_state` and the next run starts over.

Tools (`src/music/tools.ts`), over RPC and as `GET /v1/music/<name>`:

| RPC | GET | Answers |
|---|---|---|
| `recentListening({ window: "7d" \| "30d" })` | `recent?window=` | plays, top artists and tracks lately |
| `topMusic({ kind, period, limit })` | `top?kind=&period=&limit=` | top artists, tracks or albums: `all`, `2024` or `2024-03` |
| `artistStory({ name })` | `artist?name=` | plays, rank, first and last heard, peak month, by year |
| `listeningTrends({ months })` | `trends?months=` | plays, artists and new artists per month |
| `listeningHabits()` | `habits` | busiest hour and day, share by time of day |
| `musicStatus()` | `status` | listens counted, newest listen, last run |

## Daily sources (13:47 UTC)

Each has a `snapshot` at `GET /v1/snapshot/<name>` in the shape of today's
`src/data` file, rebuilt after every run: JSON, or the file itself when the
source names a `snapshotType` (bike's CSV). Snapshots and tools are public, so
they publish only what the site already does.

- **hevy** (`src/hevy/`, secret `HEVY_API_KEY`, GET only: the key can
  write). Private tables keep every workout and every set
  (`hevy_workouts`, `hevy_sets`, `hevy_templates`), for future cards; the
  snapshot runs `tools/hevy/lib.mjs` `summarise()` on them, aggregates
  only. Tools: `weeks`, `muscles`, `status`.
- **github** (`src/github/`, secret `GITHUB_TOKEN`). Contribution days,
  repos, commits and upstream PRs; private repos are stored by hashed id,
  never by name. Snapshot: `tools/github-stats/lib.mjs` `summarise()`.
  Tools: `contributions`, `streaks`, `stars`, `upstream`.
- **pageviews** (`src/pageviews/`, secret `GOATCOUNTER_TOKEN`, var
  `GOATCOUNTER_CODE`). Daily visitors for every path. The snapshot is
  unfiltered; the site build keeps only real posts and demos with
  `forSite(snapshot, { posts, demos })` (`src/pageviews/site.ts`). The
  committed history imports once with `importSQL` (`src/pageviews/import.ts`).
  Tools: `top`, `trend`, `page`.
- **bike** (`src/bike/`, KV namespace `TOKENS`, secrets `LYFT_CLIENT_BASIC`
  and `LYFT_DEVICE_HEADERS`). Bay Wheels' lifetime totals, the way the Lyft
  app reads them: the refresh token in KV (`lyft_refresh_token`) mints an
  access token for Bay Wheels' GraphQL. **The refresh token rotates on
  every use**: the new one is in KV before anything is written to D1, a
  failed KV write fails the run, and nothing else may spend it (moved here
  from the nightly by `.github/workflows/bike-handoff.yml`). `bike_daily` is
  `src/data/bike-stats.csv` row for row, and the snapshot is that CSV,
  served as `text/csv`. `bike_rides` is PRIVATE (stations reveal home and
  work) and empty until the ride-history query is known. The committed CSV
  imports once with `importSQL` (`src/bike/import.ts`). Tools: `totals`,
  `months`, `longest_ride` (not available until rides are collected).

## Collected elsewhere

- **amc** (`src/amc/`, migration `0006_amc.sql`). The A-List history from
  Cinemoo, which refuses Cloudflare's IPs: the homelab runner collects it
  (`.github/workflows/amc.yml`, `tools/amc/*.mjs`) and writes D1 over the
  REST API (`tools/data/d1.mjs`, `CLOUDFLARE_API_TOKEN` with D1: Edit). No
  cron here; with no `collect`, its snapshot is built from D1 on request:
  `{ amc, films }`, today's `amc.json` and `amc-films.json`. `amc_orders`
  keeps each order's CSV row (`raw`: seats, price, order number) privately;
  `amc_films` is hand-editable and never deleted from. The committed files
  import once with `importSQL` (`src/amc/import.ts`). Tools: `recent`,
  `counts`, `film` (seen films only: no prices, seats, ids or bookings).

## Volo (Wednesdays and Thursdays, 13:47 UTC)

- **volo** (`src/volo/`, KV namespace `TOKENS`). Every season and game the
  account has played, from the player dashboard's Hasura GraphQL: a
  `webRefresh` trades the refresh token in KV (`volo_refresh_token`) for an
  access token, then one Seasons query (PLAYER role) answers with the whole
  history. **The refresh token rotates on every use**, as Bay Wheels' does:
  the new one is in KV before anything is written to D1, a failed KV write
  fails the run, and nothing else may spend it (moved here from the nightly
  by `.github/workflows/volo-handoff.yml`; `tools/volo/fetch.mjs` takes an
  access token only). Its own cron, `47 13 * * 3,4`: games are Tuesday
  nights, and two runs a week spend the token two times, not seven.
  `tools/volo/lib.mjs` (shared with fetch.mjs) builds the seasons, and each
  run replaces `volo_seasons` and `volo_games`; it fails rather than write
  with no registrations, not one recorded result, or fewer seasons or
  results than D1 holds. The snapshot is `src/data/volo.json` byte for
  byte. A game with no recorded result is null, never 0–0. `raw` keeps the
  league's name and deep link (they name the place), so nothing public
  reads it. No import: every run rewrites the whole history. Tools:
  `seasons`, `recent`, `next`.

## Run and deploy

```sh
cd data
bunx wrangler@4 d1 migrations apply tristantimblin-data --local
bun run dev                                   # wrangler dev --test-scheduled
curl "http://localhost:8787/__scheduled?cron=7+*+*+*+*"
curl http://localhost:8787/v1/music/top
bun run deploy                                # remote migrations, then deploy
```

`LISTENBRAINZ_TOKEN` (optional, raises the rate limit) is a Worker secret,
and in `data/.dev.vars` locally (git-ignored). Unit tests run the SQL on
bun:sqlite: `bun test ./data`.
