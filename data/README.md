# Data Worker

Scheduled jobs that write one D1 database (`tristantimblin-data`), and the
narrow tools that read it. It's the only Worker bound to D1: the /ask Worker
and the MCP server call its tools over a service binding (RPC) and never see
SQL. Music is the first source; the GitHub Actions data jobs move here one
at a time.

## Music

The plays come from the Spotify scrobbler (the `spotify-scrobbler` Worker,
over the `SCROBBLER` service binding, `src/music/scrobbler.ts`) when it's
bound, else from ListenBrainz (listenbrainz.org/user/tristimb, var
`LISTENBRAINZ_USER`, required then; `LISTENBRAINZ_TOKEN` optional). Removing
the binding is the rollback. Every hour at :07 the Worker counts the new ones
(`src/music/collect.ts`).

The source keeps every play, so D1 keeps only what the chat answers from
(`migrations/0001_music.sql`):

- `music_recent`: the last 30 days of plays.
- `music_counts`: plays per artist, track and album, all time, by year and
  by month (Pacific time). Closed months keep their top 25, closed years
  their top 50; all time keeps every artist and the top 500 tracks and
  albums.
- `music_months`: plays and distinct artists per month.
- `music_hours`: plays by weekday and hour.

When the source holds more listens than were counted (history imported
later), the next run clears the tables and counts everything again, up to
60,000 listens a run. A new stat means a new table and a rebuild:
`DELETE FROM music_state` and the next run starts over.

Tools (`src/music/tools.ts`), over RPC (`call("music", <name>, input)`) and
as `GET /v1/music/<name>?<input>`. /ask reads none of them yet. Every
rollup answer carries `through`, the Pacific day of the newest listen
counted; an empty DB answers the same keys with `through` null.

| Tool | Input | Answers |
|---|---|---|
| `recent` | `window`: `7d` (default) or `30d` | plays, top artists and tracks, `from`/`through` |
| `top` | `kind` (artist, track, album), `period` (`all`, `2024`, `2024-03`), `limit` 1 to 10 | top entries |
| `artist` | `name` | plays, rank, first and last heard, peak month, by year; a miss is `found: false` with `candidates` |
| `trends` | `months` 1 to 24 | plays, artists and new artists per month |
| `habits` | | busiest hour and day (null with no plays), share by time of day |
| `day` | `date` (`YYYY-MM-DD`, Pacific) | every play that day, from the scrobbler (BadInput without it) |
| `status` | | listens counted, newest listen, last run, the source and the scrobbler's health |

## Daily sources (13:47 UTC)

Each has a `snapshot` at `GET /v1/snapshot/<name>` in the shape of today's
`src/data` file, rebuilt after every run: JSON, or the file itself when the
source names a `snapshotType` (bike's CSV). Snapshots and tools are public, so
they publish only what the site already does.

- **hevy** (`src/hevy/`, secret `HEVY_API_KEY`, GET only: the key can
  write). Private tables keep every workout and every set
  (`hevy_workouts`, `hevy_sets`, `hevy_templates`), for future cards; the
  snapshot runs `src/hevy/rules.ts` `summarise()` on them, aggregates
  only. Tools (`src/hevy/tools.ts`), through yesterday so nothing says he's
  at the gym today: `weeks` (`weeks`, 1 to 26; its answer's schema is
  `packages/domain/src/hevy.ts`, which /ask parses it with), `muscles`
  (`days`, 7 to 90, a `from`/`through` range) and `status`. An empty DB
  answers the same keys: `muscles` with `through` null, `weeks` with every
  count 0 (its `through` stays a date until /ask's schema allows null).
- **github** (`src/github/`, secret `GITHUB_TOKEN`). The GraphQL API
  (`api.ts`, which refuses an empty calendar: a broken token reads as one)
  gives two years of contribution days, commits by repository, the past
  year's upstream PRs and his public repositories' stars; `collect.ts`
  writes them in one batch. A private repository is stored by hashed id,
  visibility and language only, never by name, and its PRs not at all. The
  snapshot (`read.ts`) is `summarise.ts` `summarise()`, which holds
  `github.json`'s privacy rules. Tools (`tools.ts`, schemas in
  `packages/domain/src/github.ts`): `contributions({ days })` (/ask reads
  it, so its `to` and empty `{ days, contributions: 0 }` stay until a
  both-shapes step), `streaks()` (`from`/`through`, `active`, `current`,
  `longest`), `stars({ limit })` and `upstream({ limit })` (`pulls`).
- **pageviews** (`src/pageviews/`, secret `GOATCOUNTER_TOKEN`, var
  `GOATCOUNTER_CODE`). Daily visitors for every path, from GoatCounter's
  API (`api.ts`); each run replaces a trailing 45 days (`collect.ts`). The
  snapshot (`read.ts`) is unfiltered; the nightly pull keeps only real posts
  and demos with `forSite(snapshot, { posts, demos })` (`@whois/domain/pageviews`).
  The committed history imports once with `importSQL` (`src/pageviews/import.ts`).
  Tools (`tools.ts`; no clock: every window ends on the last day collected,
  `through`): `top({ window, kind, limit })` and `trend({ days, by })` answer
  `from`/`through`, and `page({ path })` (a slug or a path) answers reads,
  `first`, `last` and `months`; a miss is `found: false` with `candidates`.
  An empty DB answers the same keys, `through` null. /ask reads none of
  them, so they have no domain schema.
- **bike** (`src/bike/`, KV namespace `TOKENS`, secrets `LYFT_CLIENT_BASIC`
  and `LYFT_DEVICE_HEADERS`). Bay Wheels' lifetime totals, the way the Lyft
  app reads them (`src/bike/api.ts`): the refresh token in KV
  (`lyft_refresh_token`, rotated through `src/tokens.ts`) mints an access
  token for Bay Wheels' GraphQL. **The refresh token rotates on
  every use**: the new one is in KV before anything is written to D1, a
  failed KV write fails the run, and nothing else may spend it (moved here
  from the nightly by `.github/workflows/bike-handoff.yml`). `bike_daily` is
  `src/data/bike-stats.csv` row for row, and the snapshot is that CSV,
  served as `text/csv`. `bike_rides` is PRIVATE (stations reveal home and
  work) and empty until the ride-history query is known. The committed CSV
  imports once with `importSQL` (`src/bike/import.ts`). Tools
  (`src/bike/tools.ts`): `totals`, `months` (its answer's schema is
  `packages/domain/src/bike.ts`, which /ask parses it with) and `longest`
  (`available: false` until rides are collected). An empty log answers
  the same keys, `through` or `date` null.
- **amc** (`src/amc/`, migration `0006_amc.sql`, KV namespace `TOKENS`,
  secret `TMDB_TOKEN`). The A-List history from Cinemoo's MCP server
  (`www.cinemoo.app/api/mcp`, Streamable HTTP): an OAuth refresh grant
  (public client, no secret) trades the refresh token in KV
  (`cinemoo_refresh_token`) for an hour's access token, then `list_visits`
  (excluded visits included) pages to the end (`src/amc/api.ts`).
  **The refresh token rotates on every use**, as Bay Wheels' does: the new
  one is in KV before anything is written to D1, a failed KV write fails
  the run, and nothing else may spend it. Visits become `amc.json`'s movies
  by `visitOrders` (`src/amc/api.ts`) (no excluded, refunded,
  cancelled or unconfirmed visits; theatre wall-clock time; `upcoming` for
  a booking), and each run replaces `amc_orders`,
  keeping the visit whole in `raw` (PRIVATE: seats, prices, ids). Then
  `amc_films`, hand-editable and never deleted from, gains each new film's
  IMDb id and genre from Wikidata (`src/amc/enrich.ts`) and its poster
  from TMDB (`src/amc/posters.ts`; a miss is asked again weekly), else
  the visit's own `posterPath` (a TMDB path too); only changed films are
  written, so hand edits stay. A Wikidata or TMDB failure writes nothing
  for that film and is retried tomorrow; it doesn't fail the run. The
  snapshot is `{ amc, films }`: today's `amc.json` and `amc-films.json`,
  which the nightly pulls into both files (`tools/data/pull.ts`). The
  committed files import once with `importSQL` (`src/amc/import.ts`).
  Tools (`src/amc/tools.ts`): `recent` (with each film's poster, picked
  as the homepage card picks it: `filmPoster` in
  `packages/domain/src/amc-rules.ts`), `counts` (`by` genre, theatre, month or
  year, optionally `from`/`through` inclusive dates), `film` (by name; a
  miss is `found: false` with `candidates`), and `upcoming` (films booked
  for today or later by date, with genre, IMDb id and poster; no theatre,
  time, seats or ids). Each answer's schema is in
  `packages/domain/src/amc.ts`: the /ask Worker parses `recent` and
  `upcoming` with it, and `src/amc/amc.test.ts` holds every tool's real
  answer, an empty DB's included, to it. (The pure rules are in
  `amc-rules.ts`, apart, so the homepage card doesn't bundle zod.)

  Seeding the token (once, or after the chain breaks: the run's error says
  so). Sign in to Cinemoo's MCP with any OAuth client (client
  `cmoo_client_-XnbuSpet5NUUsgGaFTETg`, scope `cinemoo:read`), save the
  tokens to a file only you can read (0600), and put the refresh token in
  KV from a file, so it's never echoed or in shell history:

  ```sh
  umask 077 && jq -j .refresh_token tokens.json > /tmp/cinemoo-refresh
  cd data && bunx wrangler@4 kv key put cinemoo_refresh_token --path /tmp/cinemoo-refresh --binding TOKENS --remote
  rm /tmp/cinemoo-refresh
  ```

  Then don't use that token anywhere else: the next refresh, anyone's,
  spends it. `TMDB_TOKEN` (a v4 read token or a v3 key) is a Worker secret:
  `bunx wrangler@4 secret put TMDB_TOKEN`. Without it, posters come from
  Cinemoo only.

## Volo (Wednesdays and Thursdays, 13:47 UTC)

- **volo** (`src/volo/`, KV namespace `TOKENS`). Every season and game the
  account has played, from the player dashboard's Hasura GraphQL: a
  `webRefresh` trades the refresh token in KV (`volo_refresh_token`) for an
  access token, then one Seasons query (PLAYER role) answers with the whole
  history. **The refresh token rotates on every use**, as Bay Wheels' does:
  the new one is in KV before anything is written to D1, a failed KV write
  fails the run, and nothing else may spend it: Volo is collected only here,
  on Cloudflare. Its own cron, `47 13 * * 3,4`: games are Tuesday
  nights, and two runs a week spend the token two times, not seven.
  `src/volo/lib.ts` builds the seasons, and each
  run replaces `volo_seasons` and `volo_games`; it fails rather than write
  with no registrations, not one recorded result, or fewer seasons or
  results than D1 holds. The snapshot is `src/data/volo.json` byte for
  byte. A game with no recorded result is null, never 0–0. `raw` keeps the
  league's name and deep link (they name the place), so nothing public
  reads it. No import: every run rewrites the whole history. Tools:
  `seasons`, `recent` (`limit`, 1 to 20) and `next` (the next fixture, or
  `game: null`); each answers `through`, the Pacific day of the last run,
  null before the first. To re-seed a stranded token, log in with the
  volo-sports skill, save its refresh token to a private file, and:

  ```sh
  umask 077  # before saving the token to /tmp/volo-refresh
  cd data && bunx wrangler@4 kv key put volo_refresh_token --path /tmp/volo-refresh --binding TOKENS --remote
  rm /tmp/volo-refresh
  ```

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

CI deploys it too, once the repository variable `DATA_WORKER_DEPLOY` is set
to `true` (Settings → Secrets and variables → Actions → Variables; off by
default): the `deploy-data` job in `.github/workflows/deploy.yml` runs on
master pushes that touch `data/` or what it bundles, and on manual runs,
applying the remote migrations, then deploying, with the site's Cloudflare
credentials (the token needs D1: Edit and Workers Scripts: Edit).

Type-check it with `bunx tsc -p data` (CI runs `bun run typecheck`, both
Workers). Its runtime and `Env` types are `worker-configuration.d.ts`,
generated: rerun `bunx wrangler@4.173.1 types` here after a `wrangler.jsonc`
change.
