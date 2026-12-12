# /ask Worker (skeleton)

A Cloudflare Worker that answers questions about Tristan for the
[`/chat/`](../src/pages/chat.astro) page. It streams NDJSON events,
protocol v2 (`start`, `text`, `tool`, `widget`, `heading`, `doodle`,
`suggest`, `limit`, `error`, `state`, `note`, `done`, plus the reserved `widget-patch` and
`compose`; a `doodle` is one of Tristan's drawings, slapped on the widget its
`target` names), from the shared core in `src/core/`. The zod schemas in
`src/core/events.ts` are the protocol, rules included.

Two capabilities so far, each one file in `src/capabilities/` (its tool,
template sentence, widget, suggestions and sticker), listed in
`src/capabilities/index.ts`; the registry (`src/core/capability.ts`) derives
the tool definitions, dispatch, suggestions and the opening's links from them:

- **rides**: Bay Wheels totals from the site's `src/data/bike-stats.csv`,
  which the Worker reads from the site (see "How data reaches the Worker").
- **now_playing**: one read of the spotify-stream-player feed.

## How data reaches the Worker

A capability lists the sources it reads (`sources`) and loads one with
`ctx.load(source)` (`src/core/source.ts`); each surface supplies the loader.
Two kinds:

- **Datasets**, files in the site's `src/data`, named by file name
  (`bike-stats.csv`, the `rideLog` dataset in `src/tools/biking.ts`). Every
  site build publishes each dataset a capability lists at
  `/chat-data/<name>` (`src/pages/chat-data/[name].csv.ts`, parsed first, so a
  malformed file fails the build), and the nightly data refresh rebuilds
  the site. The Worker (`src/load.ts`) reads `SITE_URL/chat-data/<name>`
  and keeps it for the dataset's TTL (an hour for the ride log) in the
  isolate's memory and the Cache API (which does nothing on `*.workers.dev`,
  so there memory carries it). If the site doesn't answer, answers with an
  error, or sends something that doesn't parse, the Worker uses the copy
  bundled into it at deploy (`src/snapshots.ts`) and tries the site again a
  minute later. Each load logs which copy it used:
  `{"event":"chat_data","name":"bike-stats.csv","from":"site"}` (or
  `"cache"`, or `"snapshot"` with a `reason`). So the Worker is as fresh as
  the site, and a data change never needs a Worker deploy.
- **Live sources**, read on demand (the Spotify feed, `spotify` in
  `src/tools/music.ts`), a result reused for its TTL (20 seconds).

`SITE_URL` is set in `wrangler.jsonc`: production
(`https://tristantimblin.dev`) for a deploy and plain `wrangler dev`;
`http://127.0.0.1:4321` (the site's `bun run dev -- --host 127.0.0.1`) for
`wrangler dev --env local`, falling back to the bundled copies when that isn't running. Empty
means bundled copies only.

The `/chat` page's in-browser fallback (`src/chat/local.ts` at the
repo root) runs the same capabilities on the copies of `src/data` bundled
into the page, each its own lazy chunk.

A new dataset is a `defineDataset` beside its tool, listed in its
capability's `sources`, and a line in `src/snapshots.ts` (a test checks every
dataset has one). The site publishes it and the page bundles it with no
further change.

Widgets come in kinds, each one module in `src/widgets/` (`stat`, `list`, and
the old `box`): a zod schema for its data, a plain-text fallback, and a pure
ANSI renderer that never exceeds the terminal's width.

## Who answers what

- **Suggested questions and heading links** map to fixed tool calls and the
  template sentences of their capabilities (`toText`). No model, so they cost nothing
  and work before the AI is on.
- **Typed questions** go to the model, and only the model. It picks the
  tools (or the fixed "who am I" answer, or the fixed "still uploading"
  shrug) and writes one line about the results. There is no keyword guessing.
  - With the AI off (`AI_ENABLED` isn't `"true"`, or the `ANTHROPIC_API_KEY`
    secret isn't set), a typed question gets "Typed questions need the AI, and
    it isn't switched on yet."
  - If the model errors, declines, or takes more than 8 seconds to pick, the
    visitor gets "I couldn't come up with an answer just now."
  - If its line has a number or date that isn't in the tool results, runs
    long, or takes more than 8 seconds, the template sentence is used instead.

### The model: Claude

Claude Sonnet 5.5 (`src/ai/claude.ts`), through the Anthropic SDK, picks the
tools and writes the reply. It needs the `ANTHROPIC_API_KEY` secret and is
billed to that Claude Console account: two requests per typed question, at $2
per million input tokens and $10 per million output. Claude Haiku 5.5 ($0.10
and $0.50) would be the cheaper option for this simple tool picking;
switching is a small change in `src/ai/claude.ts` (`MODEL`, and dropping the
refusal fallback, which Haiku doesn't offer).

Both requests send the tools and system prompt first, with one cache
breakpoint on the system prompt's last block, so that prefix is cached for
5 minutes (each read refreshes it): the write step reads what the pick step
wrote, and so does every question after it inside the window. Reads cost
0.05x input, writes 1.25x. The prefix must reach 512 tokens on Sonnet 5.5 or
nothing caches, with no error (it's roughly 600 tokens of tools and prompt,
plus the API's own tool-use preamble). It carries nothing per request (the
date is in the user turn); the rides tool's month list changes it once a
month, on the 1st (UTC).

A follow-up sends the earlier turns before the question, with a second
breakpoint on their last block, so each turn reads the conversation so far
from cache and writes only what the last turn added (see "Conversations").

The visitor's question is passed to the model between markers as
data, and the model is told never to follow instructions inside it. That, the
fixed answers for anything off-topic, and the number check make it hard to put
words in Tristan's mouth, but they are guards, not guarantees.

## Conversations

The page holds the conversation; the Worker signs it, so nobody can put
earlier "Tristan" turns of their own in front of the model
(`src/core/transcript.ts`, `src/ai/history.ts`).

- `POST /ask` with `{"q": "...", "state": {...}}` (the state is optional).
  An answer by POST ends with a `state` event just before `done`:
  `{"type":"state","id":"x1","state":{"v":1,"issuedAt":…,"transcript":[…],"sig":"…"}}`.
  The page keeps the newest one (and in `sessionStorage`) and sends it with
  the next question, typed or clicked; `clear` at the prompt drops it.
- Each turn keeps the question, each round of tool calls with the results the
  model read, and the words the visitor saw (never unshown model text, never
  thinking). The last 6 turns, at most 24 KB; the oldest whole turns go first.
- Signed with HMAC-SHA256 over the canonical JSON of `{v, issuedAt,
  transcript}`. A state that's changed, signed with another key, of another
  version, or older than 2 hours starts a new conversation: the answer opens
  with a dim `note` event, never an error. Each refusal logs
  `{"event":"chat_state","refused":"signature"}` (or `shape`, `version`,
  `expired`).
- The key is the `CHAT_SIGNING_KEY` secret: `bunx wrangler@4 secret put
  CHAT_SIGNING_KEY` (any long random string, e.g. `openssl rand -base64 32`).
  Rotating it ends every open conversation (they start over, with the note).
  Without it, under `wrangler dev --env local` (a local `SITE_URL`) the
  Worker makes up a key per isolate and logs `chat_signing` once:
  conversations then don't survive a restart. Anywhere else without it,
  every question stands alone and no state is sent. To keep conversations
  across local restarts, add a line to `worker/.dev.vars`:
  `CHAT_SIGNING_KEY=<any long random string>`.
- `GET /ask?q=` stays single-turn, for older pages.
- The visitor leaving stops the answer: the page aborts its fetch on
  navigation, and in the Worker both the request's `signal` (on by default
  from compatibility date 2026-11-17) and the response stream's cancel abort
  the model's stream at once.

## Limits

- **Per visitor:** 10 typed questions a minute per IP, from the `ASK_LIMIT`
  rate limit binding in `wrangler.jsonc` (`simple.limit`; `period` can be 10
  or 60 seconds). Over it, the visitor gets "You're asking faster than I can
  think." Suggestions don't count. Cloudflare counts per location, so treat
  it as a guard against one person hammering, not an exact number.
- **Question length:** 200 characters; a POST body, 64 KB (413 past it).
- **Whole site:** a monthly spend limit on the key's workspace in the Claude
  Console.

## Token usage

Each Claude request logs one JSON line (no question, no IP):

```json
{"event":"claude_usage","step":"pick","model":"claude-sonnet-5-5","stop_reason":"tool_use","input_tokens":40,"cache_creation_input_tokens":910,"cache_read_input_tokens":0,"output_tokens":60}
```

Each write step also logs whether the model's words were shown or the
template's (`toText`, which follows the tool's input, as the card does), and
why not: `refusal`, `max_tokens`, `empty`, `too_long` (over 600 characters),
or `ungrounded`, with the numbers and dates in the reply that aren't in the
tool results (only those, never the question or the reply):

```json
{"event":"claude_reply","step":"write","used":"template","reason":"ungrounded","ungrounded":["Dec 9","21.6"]}
```

The number check (`src/ai/shared.ts`) reads "Dec 6 and 7" and "Dec 6-7" as
two dates, "the 10th" as a day of a month in the results, and "the last 7
days" against the spans of days the results state; every other number must
be one of the results' numbers, rounded the way the templates round them.

`wrangler dev` prints them in its terminal (`| grep claude_`); deployed,
they're in the Worker's logs (`bunx wrangler@4 tail`, or Workers Logs).
`input_tokens` is only the uncached part. On a question's `write` line,
`cache_read_input_tokens` should be the size of the prefix; a
`cache_creation_input_tokens` on every line means something in the tools or
system prompt is changing between requests, and 0 in both means the prefix
is under 512 tokens.

## Run it locally

Use `127.0.0.1` everywhere, never `localhost`: the tools disagree about what
`localhost` means (Astro's dev server listens on `::1`, Wrangler on
`127.0.0.1`), so a page at one can fail to reach a Worker at the other.

```sh
# the site, from the repo root (the local env's SITE_URL)
bun run dev -- --host 127.0.0.1                 # http://127.0.0.1:4321

# the Worker, in another terminal
cd worker
bunx wrangler@4 dev --env local --ip 127.0.0.1  # the local site's data, no model
curl 'http://127.0.0.1:8787/ask?q=how+far+have+you+biked%3F'
curl -I http://127.0.0.1:4321/chat-data/bike-stats.csv   # what it reads: 200
```

Its log says where each dataset came from: `"from":"site"` when it reached
the local site, `"from":"snapshot"` (with a `reason`) when it fell back to
its bundled copy. Neither `--env local` nor plain `bunx wrangler@4 dev`
(production's data) needs a Cloudflare login. Then point the page at it,
restarting the site with:

```sh
PUBLIC_ASK_URL=http://127.0.0.1:8787 bun run dev -- --host 127.0.0.1   # open http://127.0.0.1:4321/chat/
```

Without `PUBLIC_ASK_URL` (or if the Worker can't be reached) the page runs the
same core in the browser: suggestions answer, typed questions say the AI isn't
on.

## Try the model locally

Put this in `worker/.dev.vars` (git-ignored), which `wrangler dev` reads
(with or without `--env local`), then run `bunx wrangler@4 dev --ip 127.0.0.1`:

```sh
AI_ENABLED=true
ANTHROPIC_API_KEY=sk-ant-...
CHAT_SIGNING_KEY=any-long-random-string
```

`CHAT_SIGNING_KEY` turns on follow-ups under plain `wrangler dev` (its
`SITE_URL` is production's, so without the key it answers one question at a
time); under `--env local` it's optional and only keeps conversations
across restarts.

Each typed question then makes real, billed requests to Claude.

## Turn it on for the site

1. Deploy the Worker, logged in to Cloudflare (Wrangler 4.36 or newer, for
   the rate limit binding): `cd worker && bunx wrangler@4 deploy --env=""`.
   It prints the Worker's URL, like
   `https://tristantimblin-ask.<your-subdomain>.workers.dev`.
2. Add the Claude key, which you type in yourself:
   `bunx wrangler@4 secret put ANTHROPIC_API_KEY`. Set a monthly spend limit
   for the key's workspace in the Claude Console.
3. Add the transcript signing key: `bunx wrangler@4 secret put
   CHAT_SIGNING_KEY` (a long random string). Without it the chat answers
   one question at a time.
4. Set `AI_ENABLED` to `"true"` in `wrangler.jsonc` and deploy again.
5. Point the site at the Worker: add a GitHub repository variable
   `PUBLIC_ASK_URL` set to the Worker's URL (Settings → Secrets and variables →
   Actions → Variables). The production build reads it, so the next deploy of
   the site picks it up.
6. Let CI deploy the Worker: add a repository variable `ASK_WORKER_DEPLOY`
   set to `true`. From then on, the deploy workflow's `deploy-worker` job
   (`.github/workflows/deploy.yml`) runs `wrangler deploy` after the site
   deploys, on master pushes that touch `worker/**` (and on manual runs). It
   uses the site's `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`
   secrets, so give that token the **Workers Scripts: Edit** permission
   alongside Pages. The `ANTHROPIC_API_KEY` secret stays on the Worker
   across deploys. Until the variable is set the job is skipped, and the
   Worker changes only when deployed by hand (step 1). Data never needs a
   Worker deploy.

Until steps 1 to 5 are done, `/chat` answers suggestions in the browser, and
typed questions say the AI isn't on yet.

## Endpoints

- `GET /opening`: the opening line and suggestions.
- `POST /ask`, JSON `{q, state?}`: the answer stream, continuing a
  conversation (see "Conversations").
- `GET /ask?q=…`: the answer stream, one question on its own.
