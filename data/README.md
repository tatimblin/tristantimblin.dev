# Data Worker

Scheduled jobs that write one D1 database (`tristantimblin-data`), and the
narrow tools that read it. It's the only Worker bound to D1: the /ask Worker
and the MCP server call its tools over a service binding (RPC) and never see
SQL. Seven sources, each a folder under `src/` listed once in
`src/sources.ts`; `src/index.ts` derives the schedule, the routes and the
RPC from that list.

## The schedule

One cron, `*/5 * * * *`, the only one in `wrangler.jsonc`. Each tick,
`scheduled()` runs the source whose run is due on Pacific clock time (each
source's `runs`, `src/source.ts` `Run`), so the times follow daylight
saving. No two runs share a tick, so each source gets an invocation to
itself: the free plan's 50 outside requests and 10 ms of CPU are per
invocation, and it allows 5 crons per account. `src/index.test.ts` checks
a winter and a summer week: every run on the 5-minute grid, never two at
once, and the morning runs before the site's nightly pull (14:00 UTC).

| Source | Runs (Pacific) |
|---|---|
| music | hourly at :05 |
| github, bike, pageviews, amc | daily at 05:20, 05:25, 05:30, 05:35 (github's releases also arrive by webhook) |
| volo | Wednesday and Thursday at 05:40 |
| hevy | daily at 05:45: no Hevy request, only the homepage snapshot rebuilt from D1 (the webhook writes the workouts) |

## Adding a data source

One source, `<s>` (one lowercase word: the same name is its folder, its
tables' prefix, its `PULLS` key, its domain schema file and its /ask source
file). Files, in `src/<s>/` unless named:

1. `migrations/000N_<s>.sql`: its tables, each commented PUBLISHED (what a
   snapshot or tool may show) or PRIVATE, plus `<s>_state` (key/value).
2. `api.ts`: the outside world, given its secrets and a `fetch`. A refresh
   token that rotates goes through `rotate()` in `src/tokens.ts` (see
   "Rotating tokens").
3. `collect.ts`: `collect(db, deps, now)`. It refuses an answer that would
   shrink the history (fewer rows than D1 holds), writes in one
   `db.batch`, and returns counts.
4. `read.ts`: `snapshot(db, now)`, if the site builds from it: the file the
   nightly pulls, as data. JSON is formatted into the file by its `PULLS`
   transform; only a file that isn't JSON is its text, with `snapshotType`
   (bike's CSV).
5. `tools.ts`: `<s><Tool>(db, input, ctx)`, under "Tool rules" below.
6. `index.ts`: only the `Source` object (`src/source.ts`): `name`, `runs`,
   `collect(env, now)` (checks secrets with `requireSecret`, builds the
   deps, returns `{ rows, note }`), `snapshot`, and `tools`, each
   `(db, i, ctx) => <s><Tool>(db, { days: i.days }, ctx)`, passing each
   input by name.
7. `<s>.test.ts` (bun:sqlite, `src/db.test-helper.ts` `testDB()`, and
   `fakeKV` for tokens), in these blocks: `collect` (writes, the refusals,
   a re-run), `tools` (full and empty DB) and `the Worker` (the tools by
   name over GET and RPC, so `index.ts` passes each input); `privacy`
   (nothing PRIVATE in a snapshot or a tool's answer) when it has a PRIVATE
   table or column; and `contract` when /ask reads a tool.

Anything else in the folder is a module named for what it holds, tested
beside it: a client besides `api.ts` (music's `scrobbler.ts`), a one-time import of committed history (`import.ts`), or
pure rules, with no D1 or network, that `collect`, `read` and `tools` share
(github's `summarise.ts`, hevy's `rules.ts`, volo's `lib.ts`, amc's
`rows.ts`, music's `aggregate.ts`). Rules the site or /ask needs too go in
`packages/domain/src/<s>-rules.ts` (amc, bike).

Then register it:

- a line in `SOURCES` (`src/sources.ts`);
- its `runs` on a free slot of the schedule (the test names any clash), plus
  any binding or var in `wrangler.jsonc`
  (secrets: `bunx wrangler@4 secret put`); `bun run typecheck`
  regenerates `worker-configuration.d.ts` from it;
- with a snapshot: a `PULLS` entry in `tools/data/lib.ts`, its `files`
  each with a `check`, and a `transform` from the snapshot to the file's
  text (`pretty` for tab-indented JSON; none for a `snapshotType` file,
  written as it came), and its file in
  `.github/workflows/nightly.yml` (the `DATA_*` env and the `git add`);
- a section in this README.

`src/index.test.ts` fails when two runs share a tick or a snapshot has no
`PULLS` entry.

When /ask reads a tool: its answer's zod schema goes in
`packages/domain/src/<s>.ts` (an export line in
`packages/domain/package.json`), built on `IsoDay` from
`@whois/domain/schema`, and the `contract` block runs the real tool on a
full and an empty DB and parses each answer with it. Keep zod out of a
module the homepage imports: pure rules it shares go in their own file
(`amc-rules.ts`). Changing a shape /ask reads is one PR: the tool, the
schema and /ask together.

### Tool rules

- Keys are short camelCase (`through`, `logStart`, `daysTrained`; not
  `last_day`).
- Inputs go through `wholeNumber` and `enumOf` (`src/source.ts`), which
  throw `BadInput` (a 400 over GET).
- The clock is `ctx.now` (seconds), never `new Date()`; a tool with no clock
  ends its windows on the last day collected.
- Ranges are `from`/`through` (never `to`), inclusive ISO days (Pacific:
  `localDate` and `addDays` from `@whois/domain/time`).
- An empty DB answers the same keys, `through` null.
- A lookup that misses is `found: false` with `candidates`.
- A `status` tool is optional (hevy and music have one).
- Tools are public: aggregates and what the site already shows, never a
  PRIVATE column.

## Rotating tokens

bike (`lyft_refresh_token`), amc (`cinemoo_refresh_token`) and volo
(`volo_refresh_token`) each keep a refresh token that **rotates on every
use** in the `TOKENS` KV namespace. `src/tokens.ts` `rotate()` writes the
new one to KV before anything is written to D1, and a failed KV write fails
the run, so nothing else may spend the token. When a chain breaks (the
run's error says so), get a fresh refresh token (bike: a Lyft app capture;
amc: sign in to Cinemoo's MCP with any OAuth client, client
`cmoo_client_-XnbuSpet5NUUsgGaFTETg`, scope `cinemoo:read`; volo: log in
with the volo-sports skill), save it to a file only you can read, and put
it in KV from the file, so it's never echoed or in shell history:

```sh
umask 077   # before saving the token to /tmp/refresh
cd data && bunx wrangler@4 kv key put <key> --path /tmp/refresh --binding TOKENS --remote
rm /tmp/refresh
```

Then don't use that token anywhere else: the next refresh, anyone's, spends
it. (Bike's first seed came from the repo's secrets by
`.github/workflows/bike-handoff.yml`, which can also re-seed from a fresh
`LYFT_REFRESH_TOKEN` secret with `overwrite: yes`.)

## Music

The plays come from the Spotify scrobbler (the `spotify-scrobbler` Worker,
over the `SCROBBLER` service binding, `src/music/scrobbler.ts`). Every hour
at :07 the Worker counts the new ones (`src/music/collect.ts`).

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
as `GET /v1/music/<name>?<input>`. /ask reads none of these rollup tools. Every
rollup answer carries `through`, the Pacific day of the newest listen
counted; an empty DB answers the same keys with `through` null.

| Tool | Input | Answers |
|---|---|---|
| `recent` | `window`: `7d` (default) or `30d` | plays, top artists and tracks, `from`/`through` |
| `top` | `kind` (artist, track, album), `period` (`all`, `2024`, `2024-03`), `limit` 1 to 10 | top entries |
| `artist` | `name` | plays, rank, first and last heard, peak month, by year; a miss is `found: false` with `candidates` |
| `trends` | `months` 1 to 24 | plays, artists and new artists per month |
| `habits` | | busiest hour and day (null with no plays), share by time of day |
| `day` | `date` (`YYYY-MM-DD`, Pacific, before today) | every play that day, each time rounded down to the hour, from the scrobbler (BadInput without it, or for today or later) |
| `status` | | listens counted, newest listen, last run, the source and the scrobbler's health |

The history tools (`src/music/history.ts`) don't read D1: each passes one
question through to the scrobbler's RPC of the same name, which holds every
play and answers from SQL. Input and answer are checked with
`@whois/domain/music` (the contract's shapes, snake_case keys kept as the
scrobbler writes them), with a 4s timeout. A scrobbler deployed without the
method answers `no tool music.<name>` (a 400 over GET); its `TypeError` (a
bad input) is a 400 too. Questions outside the history answer zeros and
empty lists with `complete: false`; every answer carries `since`, the
first day of the whole history (null when empty, absent from a scrobbler
older than the field). /ask reads these (`worker/src/sources/music.ts`).

| Tool | Input | Answers |
|---|---|---|
| `wrapped` | `year` (default this year, Pacific) | totals, top 5 artists and tracks, top album, late-night share, peak hour, `from`/`through`, `complete` |
| `stats` | `metric` (top, count, first, last), `kind` (artist, track, album; total with count), `period` (`all`, `2025`, `2025-03`, `2025-01-01..2025-03-31`; an object over RPC), `artist`, `track`, `limit` 1 to 20 | `rows`, or `plays`/`minutes`, or `first`/`last` |
| `moments` | `year`, `kinds` (discoveries, streaks, obsession, comebacks, late_night; comma-separated over GET), `limit` 1 to 10 | the asked moments, `from`/`to`, `complete` |
| `history` | `track_id` or `track`, `artist`, `year` | a track's plays and first and last day, its artist's plays, first day and rank in the year |

## Daily sources (05:20–05:45 Pacific)

Each has a `snapshot` at `GET /v1/snapshot/<name>` in the shape of today's
`src/data` file, rebuilt after every run: JSON, or the file itself when the
source names a `snapshotType` (bike's CSV); the nightly formats the JSON.
Snapshots and tools are public, so they publish only what the site already
does.

- **hevy** (`src/hevy/`, secrets `HEVY_API_KEY`, GET only: the key can
  write, and `HEVY_WEBHOOK_TOKEN`). Webhook-only: Hevy POSTs `{"workoutId"}`
  to `/v1/hevy/webhook` on every saved workout, with the Authorization
  header set beside the URL on developers.hevy.com (else 401); the Worker
  answers 200 at once, then `collect.ts` `collectOne` GETs that workout and
  stores it as Hevy answered it (`hevy_workouts.json`) and set by set
  (`hevy_sets`), replaced whole, so a repeat is harmless. A template D1
  lacks is filled from the bulk `/exercise_templates` list, 100 a page
  (every template on a page read is kept); the username and profile URL are
  read once. Nothing reads Hevy on a schedule: edits and deletions after a
  save aren't followed, and there is no reconcile. The 05:45 run makes no
  request; it only rebuilds the snapshot. `scripts/hevy-backfill.ts` posts
  every stored workout id to the webhook, 1.2 s apart (`--dry-run`,
  `--limit N`, `--local` for `bun run dev`; `HEVY_WEBHOOK_TOKEN` in the
  environment), as if it had always run. Private tables keep every workout and every set
  (`hevy_workouts`, `hevy_sets`, `hevy_templates`), for future cards; the
  snapshot runs `src/hevy/rules.ts` `summarise()` on them, aggregates
  only. Tools (`src/hevy/tools.ts`; their answers' schemas are
  `packages/domain/src/hevy.ts`, which /ask parses them with, beside the
  plan, Tuesday to Saturday): `muscles` (`days`, 7 to 90, through
  yesterday) and `status`; `session` (`ago`, 0 to 30, from the newest
  workout that has ended, today's included; `weekday`, 0 to 6, the newest
  on that weekday: his usual for it; its day, title, minutes, groups with
  their role, lifts, volume in lb, `best`, a new all-time best estimated max
  it set, and `endedMinutesAgo` for the hour after), `lately` (`weeks`, 2
  to 8, default 4: the muscle figure as the homepage lights it today;
  every day of those calendar weeks, planned and trained; planned days hit
  and weeks on plan; `record`, the newest new best in the last 14 days) and
  `progress` (`exercise`, one of the lifts done in the window: its title,
  with or without its "(…)", else the most trained whose title has the
  name's words, "ohp" and "rdl" spelled out; `weeks`, 4 to 52; `limit`, 1
  to 6: weighted lifts' best Epley estimated max per week, the best set
  and the gain, in whole lb). An empty DB answers the same keys with
  `through` (or `session`) null. Exercise names, workout titles and those
  lb are public; times of day and ids are not.
  The morning run reads the card's window (edits, deletions). While he's
  likely at the gym (the table above) the `recent` job reads only Hevy's
  newest page, writes what's new or edited and any template it lacks,
  and skips the snapshot; once D1 holds a workout from today it stops
  without a request.
- **github** (`src/github/`, secret `GITHUB_TOKEN`). The GraphQL API
  (`api.ts`, which refuses an empty calendar: a broken token reads as one)
  gives two years of contribution days, commits by repository, the past
  year's upstream PRs and his public repositories' stars; `collect.ts`
  writes them in one batch. A private repository is stored by hashed id,
  visibility and language only, never by name, and its PRs not at all. The
  snapshot (`read.ts`) is `summarise.ts` `summarise()`, which holds
  `github.json`'s privacy rules. Tools (`tools.ts`, schemas in
  `packages/domain/src/github.ts`): `contributions({ days })` (`from`/`through`,
  `contributions`, `active`, `busiest`, `commits`, `languages`, `projects`;
  nothing stored is the same keys with `through` null), `streaks()` (`from`/`through`, `active`, `current`,
  `longest`), `stars({ limit })` and `upstream({ limit })` (`pulls`).
  **Releases** (`releases.ts`, `github_releases`): his own PUBLIC
  repositories' published releases, one row per repository per Pacific day
  (a repository that tags several crates at once, sonos-sdk-v0.15.2 and
  sonos-api-v0.15.2, keeps the tag named for itself). The daily run reads
  each public repository's newest 10 inside the stars query (no request of
  its own; 50 on the first run, the backfill, marked done in `github_state`
  `releases_backfilled` so a webhook row first doesn't skip it); the same
  batch deletes the rows of any repository no longer in that list (made
  private, renamed, deleted; an empty list prunes nothing). And, as they happen,
  GitHub's webhook: `POST /v1/github/webhook` (secret
  `GITHUB_WEBHOOK_SECRET`; the Releases event, content type
  `application/json`), checked by `X-Hub-Signature-256` (HMAC-SHA256 of the
  raw body; no secret or a bad signature is 401; no `Content-Length`, or
  over 1 MB, is 413 before anything is read). A `deleted` or `unpublished`
  release's row is removed (a moment already showing is left to expire). A `ping`, any other event
  or action, a draft, and a private or someone else's repository answer 200
  and are ignored; a `published` release answers 200 at once, then is
  stored and handed to the ask Worker's Moments (`ASK.release()`), which
  posts the newest one on /chat for 12 hours. Set up: `scripts/github-release-hooks.sh`
  (from `data/`; needs `gh` and wrangler logged in) makes a new random
  secret, puts it in `GITHUB_WEBHOOK_SECRET` and adds or updates a
  Releases-only webhook with it on every repository in its `REPOS` list
  (URL `https://tristantimblin-data.tatimblin.workers.dev/v1/github/webhook`),
  then prints each hook's ping. **To onboard another repository**, add it to
  `REPOS` and rerun the script: a Worker secret can't be read back, so
  adding one hook means a new secret on all of them (the script does both
  sides; the secret is never printed). Without a hook the daily run still
  fills that repository's history; only the moment needs the webhook. Tool: `releases({ limit,
  days })` (`limit` 1 to 20, default 10; `days` 1 to 366 through today, or
  none: the latest whenever), newest first, each one's `date`, `repo`,
  `name`, `tag`, `version` (the tag without a crate prefix), `title`,
  `url`, `language` and `publishedAt`, and `total`, every release in the
  window however many are listed.
- **pageviews** (`src/pageviews/`, secret `GOATCOUNTER_TOKEN`, var
  `GOATCOUNTER_CODE`). Daily visitors for every path, from GoatCounter's
  API (`api.ts`); each run replaces a trailing 45 days (`collect.ts`). The
  snapshot (`read.ts`) is unfiltered; the nightly pull keeps only real posts
  and demos with `forSite(snapshot, { posts, demos })` (`@whois/domain/pageviews`).
  The committed history imports once with `importSQL` (`src/pageviews/import.ts`).
  Tools (`tools.ts`; no clock: every window ends on the last day collected,
  `through`): `top({ window, kind, limit })` and `trend({ days, by })` (`days`
  up to 366, or `"all"` from the first counted day; `by` day, week or month)
  answer `from`/`through`, and `page({ path })` (a slug or a path) answers reads,
  `first`, `last` and `months`; a miss is `found: false` with `candidates`.
  An empty DB answers the same keys, `through` null. /ask reads `trend` and
  `top` (its readers tool), with the schemas in `@whois/domain/pageviews-tools`.
- **bike** (`src/bike/`, KV namespace `TOKENS`, secrets `LYFT_CLIENT_BASIC`
  and `LYFT_DEVICE_HEADERS`). Bay Wheels' lifetime totals, the way the Lyft
  app reads them (`src/bike/api.ts`): the refresh token in KV
  (`lyft_refresh_token`, rotated through `src/tokens.ts`) mints an access
  token for Bay Wheels' GraphQL. **The refresh token rotates on
  every use**: the new one is in KV before anything is written to D1, a
  failed KV write fails the run, and nothing else may spend it (moved here
  from the nightly by `.github/workflows/bike-handoff.yml`). `bike_daily` is
  `src/2026/data/bike-stats.csv` row for row, and the snapshot is that CSV,
  served as `text/csv`. The committed CSV imports once with `importSQL`
  (`src/bike/import.ts`). Tools (`src/bike/tools.ts`, each a rule from
  `packages/domain/src/bike-rules.ts`; /ask reads all four, with the schemas
  in `packages/domain/src/bike.ts`): `totals` (lifetime, and since
  `logStart`, the log's first day), `months({ months })` (per calendar
  month, `from`/`through` where the log's gaps move a month's edge, `exact`
  when neither moved), `week({ ago })` (7 days, a missed night folded into
  the next row's day) and `best({ month })` (the days with the most miles,
  `"all"` or a month). An empty log answers the same keys, `through` null.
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
  a booking after the Pacific date, for the card and enrich), and each run replaces `amc_orders`,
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
  Tools (`src/amc/tools.ts`), seen (dated before Pacific today) and booked
  (today or later) read from the date alone, never the stored flag, so a
  late or failed run drops no film: `recent` (with each film's poster, picked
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

  The token: "Rotating tokens" above. `TMDB_TOKEN` (a v4 read token or a
  v3 key) is a Worker secret: `bunx wrangler@4 secret put TMDB_TOKEN`.
  Without it, posters come from Cinemoo only.

## Volo (Wednesdays and Thursdays, 05:40 Pacific)

- **volo** (`src/volo/`, KV namespace `TOKENS`). Every season and game the
  account has played, from the player dashboard's Hasura GraphQL: a
  `webRefresh` trades the refresh token in KV (`volo_refresh_token`) for an
  access token, then one Seasons query (PLAYER role) answers with the whole
  history. **The refresh token rotates on every use**, as Bay Wheels' does:
  the new one is in KV before anything is written to D1, a failed KV write
  fails the run, and nothing else may spend it: Volo is collected only here,
  on Cloudflare. Two runs a week (`runs` with `days`): games are Tuesday
  nights, and two runs spend the token two times, not seven.
  `src/volo/lib.ts` builds the seasons, and each
  run replaces `volo_seasons` and `volo_games`; it fails rather than write
  with no registrations, not one recorded result, or fewer seasons or
  results than D1 holds. The snapshot is `src/2026/data/volo.json`'s data,
  which the nightly's pull writes tab-indented, byte for byte as
  committed. A game with no recorded result is null, never 0–0. `raw`
  keeps the league's name and deep link (they name the place), so nothing public
  reads it. No import: every run rewrites the whole history. Tools:
  `seasons` (each season's record, `finish` where it ended after the
  playoffs, its `runs` and its `schedule` with the running run
  differential), `recent` (`limit`, 1 to 20) and `next` (the next fixture,
  or `game: null`); each takes `sport` (`all`, the default, `softball` or
  `volleyball`; /chat asks for softball) and answers `through`, the
  Pacific day of the last run, null before the first. The finish rule is
  `@whois/domain/volo-rules` `finalPlacement`, which the homepage's tile
  uses too, so topping the table and losing the Final is 2nd in both. The token: "Rotating tokens" above.

## Run and deploy

```sh
cd data
bunx wrangler@4 d1 migrations apply tristantimblin-data --local
bun run dev                                   # wrangler dev --test-scheduled
# runs what's due at `time` (ms): here 05:45 Pacific on a Tuesday, hevy's snapshot
curl "http://localhost:8787/cdn-cgi/local/scheduled?time=$(date -j -f '%Y-%m-%d %H:%M %Z' '2027-01-05 05:45 PST' +%s)000"
curl http://localhost:8787/v1/music/top
bun run deploy                                # remote migrations, then deploy
```

Unit tests run the SQL on bun:sqlite: `bun test ./data`.

CI deploys it too, once the repository variable `DATA_WORKER_DEPLOY` is set
to `true` (Settings → Secrets and variables → Actions → Variables; off by
default): the `deploy-data` job in `.github/workflows/deploy.yml` runs on
master pushes that touch `data/` or what it bundles, and on manual runs,
applying the remote migrations, then deploying, with the site's Cloudflare
credentials (the token needs D1: Edit and Workers Scripts: Edit).

Workers Logs keep the console (a run's errors) but not invocation logs
(`wrangler.jsonc` `observability`): those would store each request's URL,
tool inputs included, and the caller's IP and user agent, as the /ask
Worker's are kept out too.

Type-check it with `bun run typecheck` (both Workers; CI runs it). Its
runtime and `Env` types are `worker-configuration.d.ts`, generated and not
in git: `bun run types` (which typecheck runs first) writes it from
`wrangler.jsonc`.
