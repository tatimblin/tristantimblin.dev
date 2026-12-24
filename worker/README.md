# /ask Worker

A Cloudflare Worker that answers questions about Tristan for the
chat at [`/`](../src/pages/index.astro). It streams NDJSON events,
protocol v2 (`start`, `text`, `tool`, `widget`, `heading`, `suggest`,
`limit`, `error`, `state`, `note`, `done`), from the shared core in `src/core/`. The zod schemas in
`@whois/chat-protocol` (`packages/chat-protocol`: the events, the blocks
reducer, sanitizing and the card kinds, shared with the page) are the
protocol, rules included.

The capabilities, each one file in `src/capabilities/` (its tool,
template sentence, card and suggestions), listed in
`src/capabilities/index.ts`; the registry (`src/core/capability.ts`) derives
the tool definitions, dispatch, suggestions, the opening's links and the
system prompt's topics from them (each tool's own description says what it
answers; the prompt has no per-tool routing). Each one that isn't `partOf` another is a topic: a link
in the opening (its first suggestion) and a line in help and the prompt.
Some questions reach a capability through a generic tool instead, one per
kind of question with a `source` named by topic: `now` (music, movies,
softball, lifting: what's on now or next), `find` (movies, lifting: one
named thing), `list` (rides, music, lifting, code, movies, softball,
readers: items in an order) and `stats` (rides, music, lifting, code,
softball, readers: a total, a point a day, week, month or game, or a split
by group). Such a capability's input is the verb's own arguments
(`VERB_INPUT`: `{ verb, …args }`, less the `source`), so a stored call is
the call the model made and replays as it. Its `verbs` declare the sorts,
metrics, `by` values and periods each answers (`takes`: the verb's enums
are their union; another is refused naming these), whether it takes a
month or year by name (`named`), what a period or limit left out means
(`usual`, so a call that says it is the same call), and a `check` for a
mix it doesn't answer; `tool: false` leaves it no tool of its own (every
source's capability: rides, music, lifting, code, movies, softball and
readers). A source may be several capabilities (`source`: music's history
tools); a call goes to the one that takes its values.

- **rides**: Bay Wheels totals, months, weeks and best days, from the Data
  Worker's bike tools (`totals`, `months`, `week`, `best`): `stats(rides)`
  miles total or by day, `list(rides)` top. A `card@1`: a figure, or rows.
- **lifting**: the gym, from the Data Worker's hevy tools, one view a
  question: how it's going and how consistent (`stats` workouts by day),
  today's workout once saved, else that weekday's usual (`now`), the latest
  workout (`list` newest, one), what he trains (`stats` focus by group or
  region), his lifts' estimated maxes (`stats` e1rm by week; one lift,
  `find`). A `card@1` of the body part (the muscle figure and its side
  column; one lift's line under it as a chart), or of a grid beside its
  stats, rows, or a chart.
- **music history** (`music_wrapped`, `music_stats`, `music_moments`, partOf
  now_playing, the source music): a year wrapped (`stats` wrapped), plays
  (`stats` plays), a top (`list` top_artists, top_songs, top_albums), the
  year's moments (`list` moments, or one kind by name: streaks, …). One
  artist or song, and first and last plays, aren't asked: the shrug. Each
  a `card@1`: wrapped the minutes over its two ranked lists, the rest rows
  or a figure (no covers: the scrobbler has no image URLs).
- **code**: GitHub contributions or active days in a week or a rolling 7 or
  30 days (`stats` total), a figure with its window, from the Data Worker's
  github tools; the calendar (`stats` by day, a grid), the trend (by week),
  his languages, the projects (`list` top), and his public repositories'
  GitHub releases (`list` newest, rows); each a `card@1`. A release just
  published is also a moment (`src/moments.ts` `release()`, called by the
  Data Worker's GitHub webhook): a `card@1` figure, posted unasked for 12
  hours, replaced by a newer one.
- **movies**: what he's booked to see or has seen at AMC (the latest, or a
  month's, a year's or a period's), a `card@1` of
  rows with their posters (one film's large), from the Data Worker's amc
  tools.
- **softball**: his Volo softball (softball only, as the homepage's tile),
  from the Data Worker's volo tools: the record (`stats` record total, a
  figure), how a season went (record by game, a grid row a season, W and L
  marked, and where it finished after the playoffs), the next game and the
  latest results (`now`, `list` newest, rows), the running run
  differential (`stats` runs, a figure beside a line); `this_season` the
  latest season, else the career. Each a `card@1`. Never a place.
- **now_playing**: one read of the spotify-stream-player feed, a `card@1`
  of the track part with the track's cover and progress, which the page
  keeps live.
- **profile**: the public facts the site publishes about Tristan.
- **posts**: a search over his posts and demos, from the index the site
  publishes (`src/data/posts.json`, written from `src/content` by `bun run
  chat:posts`, which `build` runs first; `src/lib/chat-posts.ts`). A topic
  finds the posts about it (a plain word matcher: the word in its title,
  tags, description or headings, then how many passages say it); none finds the
  newest; a topic nothing matches finds nothing, and says so. A list card,
  each row linking its post. The model reads each post's slug, title,
  number, date, description and the passage the search matched best, and a
  reply after it may name nothing else (the capability's `names`, as the
  profile's) and quote nothing else (`quotes`).
- **writing**: the second tool of the posts topic (`partOf: "posts"`: not
  named in the opening or help on its own). It reads his posts for a
  question and returns two pools (`sources/posts-search.ts` readWriting): `articles`,
  the posts most ABOUT it (each post scored whole, as the posts search
  does: a lone strong sentence in an off-topic post never outranks a post
  about the topic; its best lines score a heading's word over a mention,
  and the question's words side by side),
  at most two (a third only when close), each carried whole with its best
  lines marked `»1`, `»2`, `»3` (all current posts fit whole; a post past 9,000
  characters carries its intro and best sections); and `lines`, the
  passages that speak to it most across every post, each labelled "about
  it" or "a passing mention in <title>", plus the best-matching block
  quote, labelled whose words they are. The model may also name posts by
  slug from the contents list in the cached system prompt (`ai/claude.ts`
  contents: one line a post, fenced as data), for "internal tools" → the
  dashboard post, or the post on screen for a follow-up. Its facts are the
  posts it read, whole, so a reply may name what they name. The transcript
  keeps only which posts were read and their best lines (`toHistory`),
  marked abbreviated with the posts to read again, so a later turn re-reads
  before quoting another line and never takes back an earlier answer for
  what the record leaves out (the system prompt says so too).
  "what's your latest post about?" answers free and is offered after the
  latest post. When the model's words fail (or it wrote none) and nothing
  was quoted, the template quotes the top article's best line and draws it
  late as a quote card: only a line the quote tool would take (his words,
  five at least, never a block quote). Never when the model's own words
  stand: a turn that quoted nothing chose not to.
- **quote**: the third. Up to three `{ post, text }`: each must be one
  unbroken run of that post's own words (no ellipsis inside, five words at
  least, never a block quote of someone else's), snapped to whole
  sentences, from a post read this turn or earlier in the conversation; a
  quote that isn't is refused with the reason (an `is_error` result, the
  model may fix it: a turn that calls writing or quote has one more round).
  They draw as one `card@1` of rows, a row a quote: the post, linked to the
  passage, with the line. On the chat a click moves to the post
  as a sheet over the chat, the line highlighted (`src/chat/sheet.ts`);
  Back returns to the chat as it was left (`src/chat/page.ts`). Anything a
  reply puts in quotation marks must be in one source word for word, every
  piece of a cut quote from the same one (`ai/grounding.ts` misquoted). The
  model's own words wear a faint ≈ on the page (a text event's `by`).

## How data reaches the Worker

A capability lists the sources it reads (`sources`) and loads one with
`ctx.load(source, input?)` (`src/core/source.ts`); the Worker's loader is
`src/load.ts`, which keeps each value in memory for the source's TTL and
logs every load as `{"event":"chat_data","name":…,"from":…}`. Three kinds:

- **RPC**: one Data Worker tool (`data/`), called over the `DATA` service
  binding as `call(source, tool, input)`, its answer parsed with the tool's
  zod schema from `@whois/domain` (`defineRpc` in `src/sources/<s>.ts`). A
  call that fails or doesn't parse throws: the capability says it can't
  reach it.
- **Datasets**: a file named by its name in the site's `src/data`. The one
  is the posts index (`posts.json`), which the site publishes at
  `/chat-data/<name>` (`src/pages/chat-data/posts.json.ts`) on every build.
  A site that fails or sends a file that doesn't parse throws, as an RPC
  call does.
  (The posts index is also bundled at deploy, `BUNDLED_INDEX` in
  `src/capabilities/writing.ts`, only for the prompt's contents list.)
- **Live**: read on demand (the Spotify feed, `spotify` in
  `src/sources/spotify.ts`; his Cursive reviews and comments, `cursive` in
  `src/sources/cursive.ts`, from the cursive.info appview's public search,
  scoped to his account, no secret). Tests stub them in `memoryLoader`'s
  `live` (`test-support/cursive-stub.ts`, `stubLive` for the evals): a
  live source left unstubbed reads the network.

So a data change never needs a Worker deploy. `SITE_URL` (`wrangler.jsonc`)
is production's for a deploy and plain `wrangler dev`, and
`http://127.0.0.1:4321` under `wrangler dev --env local`, which needs that
site running for the posts index.

The chat page (`/`) runs no capability itself: every answer comes from this
Worker. Its opening (heading, words, first suggestions) is built into the
page at build time from the same registry (`src/pages/index.astro`). Test
doubles (the fake model stream, the Data Worker stub, `testLoader`) live in
`test-support/`.

## Adding a source

A capability `<name>`, answered through the generic tools, reading Data
Worker source `<s>` (whose tool follows `data/README.md` "Adding a data
source", including its `contract` test and its schema in
`packages/domain/src/<s>.ts`):

1. `src/sources/<s>.ts`: `defineRpc({ source: "<s>", tool, ttlSeconds:
   RPC_TTL, parse: (raw) => Schema.parse(raw) })`, one per tool, with the
   domain schema.
2. `test-support/data-stub.ts`: `"<s>.<tool>"` in `TOOLS` (made-up answers
   in the real shape, relative to `today`) and in `EMPTY` (its answer on an
   empty DB).
3. `src/capabilities/<name>.ts`: `defineCapability({ … })`
   (`src/core/capability.ts` documents every field). Its `input` is
   `VERB_INPUT` (the verb's own arguments; `run` reads them as asked);
   `sources` lists what `run` loads. The model reaches it through `verbs`,
   not a tool of its own (`tool: false`): one entry per verb it answers
   (`now`, `find`, `list`, `stats`), each with `answers` and an `example`
   (its line in that verb's description; the system prompt doesn't route),
   `takes` (the closed values it answers: `sort`, `metric`, `by`,
   `period`), and as needed `named`, `usual` (what a period or limit left
   out means) and `check` (why a mix of values it takes doesn't fit, in
   words the model can fix). Its suggestions, templates and follow-ups
   are verb calls too (`{ verb: "stats", metric: "miles", by: "total" }`). A question shape
   no verb fits isn't answered, not given a tool of its own; `toWidget`
   builds cards with a kind's `make` (`name: "<s>"`, `title` the
   header); its first suggestion is the opening's link. A topic needs a
   `tree` line (one-word `name`, `emoji`, a `brief` of what it covers): the
   help and shrug answers' tree (topics@1) lists it and counts it.
4. A line in `REGISTRY` (`src/capabilities/index.ts`). Its place is the
   order of the opening and of the prompt's topics.
5. The prompt and the opening change on purpose, so update what pins
   them: `SYSTEM_TEXT` in `src/ai/claude.test.ts`, the opening copy, the
   help tree and suggestion ids in `src/core/capability.test.ts` and `src/core/ask.test.ts`,
   and `bun run chat:opening` (the page's `src/data/chat-opening.json`).
6. `src/capabilities/<name>.test.ts`, on `testLoader({ today, empty })`:
   the happy path, the empty one (`empty: ["<s>.<tool>"]`), unreachable (a
   `memoryLoader` with no Data Worker) and the refused inputs.
7. Evals `<name>.*` in `evals/golden.ts`: happy, empty (`stub: { empty:
   ["<s>.<tool>"] }`) and one the tools can't answer. The stub's oracle
   answers the first two from their expectations; the refusal needs an
   `OVERRIDES` entry in `evals/stub.ts` (`{ kind: "decline" }`). `bun test
   ./worker/evals` checks all three.

Rules:

- A capability never touches `src/ai/claude.ts`.
- Empty is `none(text, note, facts)`; `null` means only that a load threw
  (`toText(null)` says it can't reach it).
- A count over a period is `stats` on its source, drawn as a figure with
  its window (`src/capabilities/counts.ts`); never a cross-topic tool.
- Every widget is a `card@1` (a frame of parts), `theme@2` or `topics@1`
  (`src/capabilities/cards.test.ts`). A session's kept turns and the
  moments send an old kind upgraded (`upgradeWidget`).
- Only the verbs and decline are strict. Their schemas compile into one
  grammar, and the guard in `src/core/capability.test.ts` caps its tools,
  unions, optional fields and enum values: on 2026-12-18 all 19 tools
  strict made every model turn a 400 ("the compiled grammar is too large").
  A `takes` value grows a verb's enum, so a red guard means trimming, or a
  live check before raising a ceiling.
- Posts keep their own tool: a generic `find` over posts competed with
  `writing` (both are "about posts") and lost writing's questions, and one
  `site` tool mixing writing, quote and theme regressed routing (2026-12-19).

A new card kind: the recipe at the top of
`packages/chat-protocol/src/cards/define.ts`.

## Adding a Cursive kind

The `cursive` tool (`src/capabilities/cursive.ts`) answers from everything
Tristan writes on Cursive, one card for all of it (`card@1`, rows: a row each,
his score out of 10 or the month on the left, the name a link, a dim line,
the start of his words). Each kind of thing is one entry in `CURSIVE_KINDS`
(`src/capabilities/cursive-types.ts`). When Cursive starts carrying a new
type (hotels, books):

1. Is it a collection `src/sources/cursive.ts` already reads (`COLLECTIONS`:
   reviews and comments)? If not, add its NSID there; the read takes every
   collection listed.
2. An entry in `CURSIVE_KINDS`: its `collection`, the schema.org `types` of
   what its records are about, the card's `label` ("staying"), its `noun`,
   what it `means` (the tool's `about` input is described from it), its
   `meta` line and its `link`. A field the subject doesn't carry yet (a
   book's author) goes on `CursiveSubject` and in `subjectOf`.
3. A record of it in `test-support/cursive-stub.ts` and a case in
   `src/capabilities/cursive.test.ts` (picked by `about`, its row).
4. An eval `cursive.<kind>` in `evals/golden.ts`, asked the way a visitor
   would ("where have you stayed in Lisbon?"), graded from its card
   (`cursiveAnswer`).
5. Only if visitors should be offered it: a question in `QUESTIONS`, and
   the `topic` (which changes the prompt and the opening, so
   update their pins as in "Adding a source" step 5).

The card needs no change: a kind with something a row can't show (a stay's
dates) is a new field on `Row` (`packages/chat-protocol/src/parts/rows.ts`;
a cover image is `media`, in the images form), drawn in
`src/chat/cards/rows.ts` and its twin in `src/pages/design-system.astro`.

## Who answers what

- **Suggested questions and heading links** map to fixed tool calls and the
  template sentences of their capabilities (`toText`). No model, so they cost nothing
  and work before the AI is on.
- **What's offered next** moves on with the conversation (the registry's
  `next`, `src/core/capability.ts`): after an answer, up to three of its
  topic's deeper questions (each capability's `followups`, template-backed
  so they stay free), then other topics, five in all, and never a question
  the conversation has already asked (its signed transcript's calls). A
  clicked suggestion gets them too.
- **Typed questions** go to the model, and only the model. It picks the
  tools (or the fixed "who am I" answer, or the fixed 404
  shrug, the topics tree) and writes one line about the results. There is no keyword guessing.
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
and $0.50) is the cheaper option, and the evals compare the two
(`evals/README.md`).

To run a Worker on Haiku, set the `CLAUDE_MODEL` var to `claude-haiku-5-5`
(`claude-sonnet-5-5` is the default; nothing else is accepted):
`bunx wrangler@4 dev --env local --ip 127.0.0.1 --var CLAUDE_MODEL:claude-haiku-5-5`.
It's honoured only in local dev (a local `SITE_URL`) or when
`ALLOW_CLAUDE_MODEL` is also `"true"`, so one stray var can't move a deploy
off Sonnet; an ignored one logs
`{"event":"claude_model","ignored":"claude-haiku-5-5","reason":"not_local",…}`.
Haiku runs at the same low effort, without the refusal fallback (it has no
server-side one: a refusal ends the turn as one that stands does on
Sonnet), and the budget prices it at its own rates (`budget/pricing.ts`).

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

A conversation is a session (`src/session/`, `@whois/chat-protocol/session`),
from its first question, for a page and an A2A agent alike; the Worker
signs the conversation's state, so nobody can put earlier "Tristan" turns of
their own in front of the model (`src/core/transcript.ts`,
`src/ai/history.ts`), and the session keeps it, never the page.

- `POST /ask` with `{"q": "...", "session"?: "<id>", "from"?: "<page tag>"}`.
  With no session (one that isn't an id, or one that has expired: an
  expired id is never started again) the question starts a new one. Every answer names
  its session right after `start`:
  `{"type":"session","id":"k1","session":"<22 chars>","expiresAt":…,"turn":3}`,
  and the page puts it in its address (`/?s=<id>`). `clear` at the prompt
  leaves it: the next question starts another.
- **One turn at a time.** A question begins a turn in the session's
  Durable Object (`begin`: a lock with a 90 s deadline, so a Worker that
  dies mid-answer frees it), its events are relayed there in batches as
  they stream (`src/session/relay.ts`: 32 events, or 120 ms), and it
  finishes with the conversation's newest signed state (`finish`). A
  question asked meanwhile gets `{"type":"busy","text":"…"}` and nothing
  else; the page waits for the turn's end on the socket and asks again.
- **Everyone on the link is live together.** The Durable Object sends each
  turn to every open page's socket (`GET /session/<id>/live?after=<n>`) as
  `{"type":"turn","n","q","events","start"?,"end"?}`, after a catch-up of
  every turn after `n` as it opens. The asking page draws its own answer
  from its POST and skips the socket's copy, and the replay's, by the
  turn's `from` (its random per-page tag). `GET
  /session/<id>` answers the view, the expiry and the kept turns, which a
  page opening the link replays at once.
- **The replay log**: one storage key per turn (`turn:<n>`), its events
  compacted as the page draws them (a paragraph's deltas joined, a tool
  line or card replaced in place) and capped at 64 KB (a Durable Object
  value's cap is 128 KiB; past it the turn is `cut`), the newest 30 turns.
  The session, log and all, is deleted 24 hours after its last turn or
  theme change. At most 20 sockets per session.
- Each turn keeps the question, each round of tool calls with the results the
  model read, and the words the visitor saw (never unshown model text, never
  thinking). The last 6 turns, at most 24 KB; the oldest whole turns go first.
- `cid` is the conversation's id: 16 random characters made on its first
  turn and kept for every turn after. The logs key on it (and the turn
  number), never on an IP. `turns` counts every turn the conversation has
  had (the transcript keeps only the newest 6), for the turn cap.
- Signed with HMAC-SHA256 over the canonical JSON of `{v, issuedAt, cid,
  turns, transcript}`. A state that's changed, signed with another key, of another
  version, or older than its session's 24 hours starts a new conversation: the answer opens
  with a dim `note` event, never an error. Each refusal logs
  `{"event":"chat_state","refused":"signature"}` (or `shape`, `version`,
  `expired`).
- The key is the `CHAT_SIGNING_KEY` secret: `bunx wrangler@4 secret put
  CHAT_SIGNING_KEY` (any long random string, e.g. `openssl rand -base64 32`).
  Rotating it ends every open conversation (they start over, with the note).
  Without it, under `wrangler dev --env local` (a local `SITE_URL`) the
  Worker makes up a key per isolate and logs `chat_signing` once:
  conversations then don't survive a restart. Anywhere else without it,
  every question stands alone (in its session) and no state is kept. To keep conversations
  across local restarts, add a line to `worker/.dev.vars`:
  `CHAT_SIGNING_KEY=<any long random string>`.
- The visitor leaving stops the answer: the page aborts its fetch on
  navigation, and in the Worker both the request's `signal` (on by default
  from compatibility date 2026-11-17) and the response stream's cancel abort
  the model's stream at once.

## Limits

Every limit on the model is answered the same way: a `limit` event, which
the page shows as a plain line (`{"type":"limit","reason":"rate"|"budget"|"turns","text":"…"}`),
then the suggestions. No model call is made, and suggestions (and the
template questions they lead to) still answer: they never need the model.

- **Per visitor, every question:** 30 a minute per IP, suggestions
  included, from the `TURN_LIMIT` rate limit binding, checked before the
  question begins a turn or makes a session: over it, a `limit` line and
  nothing else.
- **Per visitor:** 10 typed questions a minute per IP, from the `ASK_LIMIT`
  rate limit binding in `wrangler.jsonc` (`simple.limit`; `period` can be 10
  or 60 seconds). Over it, the visitor gets "You're asking faster than I can
  think." (`reason: "rate"`). Suggestions don't count. Cloudflare counts per
  location, so treat it as a guard against one person hammering, not an
  exact number. The IP is the limiter's key only: it's never logged.
- **Per conversation:** 30 turns (`MAX_CONVERSATION_TURNS`,
  `src/session/core.ts`), counted in the signed state, across everyone on
  its link. Past it, typed questions
  get "that's as long as one conversation goes. Type clear to start a new
  one" (`reason: "turns"`).
- **Per day:** the daily budget, below (`reason: "budget"`).
- **Question length:** 200 characters; a POST body, 64 KB (413 past it).
- **Whole site, per month:** the spend limit on the key's workspace in the
  Claude Console. It stays the backstop: the daily budget counts what this
  Worker spends by its own arithmetic, so a price change it doesn't know
  about, or a bug, is caught there.

## The daily budget

`src/budget/`: one Durable Object for the whole site (`Budget`, SQLite-backed,
reached as `BUDGET.getByName("global")`) keeps each UTC day's spend on the
model in micro-dollars, against `DAILY_BUDGET_USD` (a var in
`wrangler.jsonc`, `"2"` by default).

- **Before** the model runs, a typed question reserves its ceiling, $0.20
  (`TURN_ESTIMATE_MICROS` in `src/budget/pricing.ts`: four requests of a
  12K-token prompt written to the cache plus the full 2,000 output tokens,
  where a typical turn costs about $0.01). If today's spend plus every open
  reservation plus this one would pass the cap, it's refused: no model call,
  and the visitor reads "I've used up today's thinking budget. Try a
  suggestion, or come back tomorrow."
- **After** the turn (however it ends, the visitor leaving included), it
  settles with what its requests really cost, priced from the usage the API
  reported (`PRICES` in `src/budget/pricing.ts`: Sonnet 5.5 at $2 in, $10
  out, $2.50 cache write, $0.10 cache read per million; check them against
  Anthropic's pricing page when they change). The settle runs in the
  background (`waitUntil`): one call before the model, one after.
- Because every turn reserves its ceiling first, turns running at once can't
  pass the cap; only a turn that costs more than its $0.20 could, by the
  difference. A reservation that never settles (the isolate died) expires
  after 2 minutes and is charged in full. The day rolls over at midnight
  UTC; a turn reserved before it is charged to its own day.
- **Fails closed:** if the Durable Object can't be reached (or isn't
  bound), typed questions get "I can't think right now" and no model call;
  the `budget` log line says `"error":"unreachable"`.

**Change the cap:** edit `DAILY_BUDGET_USD` in `wrangler.jsonc` and deploy
(`"0"` keeps the model off). It's read on every call, so it applies from the
deploy on, to the day already under way.

**Read today's spend:** every typed turn that reaches the budget logs one
line:

```json
{"event":"budget","cid":"Ki_pjOsOn3ctNS2a","turn":2,"reservedMicros":200000,"actualMicros":1712,"remainingMicros":1798288}
{"event":"budget","cid":"…","turn":1,"refused":true,"reservedMicros":0,"actualMicros":0,"remainingMicros":150000}
```

so `bunx wrangler@4 tail --format json | grep '"event":"budget"'` shows
the remaining budget as turns happen. For a number on demand, set the
optional `BUDGET_READ_TOKEN` secret (`bunx wrangler@4 secret put
BUDGET_READ_TOKEN`, a long random string) and ask:

```sh
curl -H "authorization: Bearer $BUDGET_READ_TOKEN" https://tristantimblin-ask.<subdomain>.workers.dev/budget
# {"spentUsd":0.42,"capUsd":2}
```

Without the secret, or with the wrong token, `/budget` is a 404 like any
unknown path. It never returns more than those two numbers.

## Logs

Every line a turn logs carries the conversation's `cid` and the `turn`
number (1 for its first), right after `event`: `chat_data`, `chat_state`,
`claude_usage`, `claude_reply` and `budget`. So `grep <cid>` gives one
conversation, start to end. No line ever holds an IP, a user agent, the
question or the reply. (A deploy without `CHAT_SIGNING_KEY` has
no conversation: each question gets a fresh `cid` and `turn` 1.)

Deployed, they're kept in Workers Logs, with invocation logs off (those
would store the URL and headers).

## Token usage

Each Claude request logs one JSON line (no question, no IP; the `cid` and
`turn` of "Logs" are left out of these examples):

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

The number check (`src/ai/grounding.ts`) reads "Dec 6 and 7" and "Dec 6-7" as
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
curl http://127.0.0.1:8787/ask -d '{"q":"how far have you biked?"}'
curl -I http://127.0.0.1:4321/chat-data/posts.json   # what it reads: 200
```

Its `chat_data` log lines say where each load came from; a source it can't
reach answers "can't reach" instead. Plain `bunx wrangler@4 dev` needs no
Cloudflare login; `--env local` calls the deployed Data Worker over a remote
binding, which does (`wrangler login`). Then point the page at it,
restarting the site with:

```sh
PUBLIC_ASK_URL=http://127.0.0.1:8787 bun run dev -- --host 127.0.0.1   # open http://127.0.0.1:4321/
```

Without `PUBLIC_ASK_URL` (or if the Worker can't be reached) every question
is told the server couldn't be reached.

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

Each typed question then makes real, billed requests to Claude, counted
against `DAILY_BUDGET_USD` by a local copy of the budget's Durable Object
(kept by `wrangler dev` under `worker/.wrangler/state`). To see the budget's
limit line without calling the model, start it with the cap at 0 and a
dummy key:

```sh
bunx wrangler@4 dev --env local --ip 127.0.0.1 \
  --var AI_ENABLED:true --var ANTHROPIC_API_KEY:sk-dummy --var DAILY_BUDGET_USD:0
```

## Turn it on for the site

1. Deploy the Worker, logged in to Cloudflare (Wrangler 4.36 or newer, for
   the rate limit binding): `cd worker && bunx wrangler@4 deploy --env=""`.
   It prints the Worker's URL, like
   `https://tristantimblin-ask.<your-subdomain>.workers.dev`.
2. Add the Claude key, which you type in yourself:
   `bunx wrangler@4 secret put ANTHROPIC_API_KEY`. Set a monthly spend limit
   for the key's workspace in the Claude Console: the backstop behind the
   daily budget (`DAILY_BUDGET_USD`, see "The daily budget"; the first
   deploy creates its Durable Object, migration `v1`). Optionally, set
   `BUDGET_READ_TOKEN` to read today's spend at `/budget`.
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
   deploys, on every master push that deploys the site (and on manual runs). It
   uses the site's `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`
   secrets, so give that token the **Workers Scripts: Edit** permission
   alongside Pages. The `ANTHROPIC_API_KEY` secret stays on the Worker
   across deploys. Until the variable is set the job is skipped, and the
   Worker changes only when deployed by hand (step 1). Data never needs a
   Worker deploy.

Until steps 1 to 5 are done, the chat (`/`) answers nothing but its opening: every
question is told the server couldn't be reached.

## Evals

A golden set of typed questions, graded by code against the ride log
(tools and arguments, widgets, the words, grounding, voice), runs against a
local Worker with the model on: `bun worker/evals/run.ts --url
http://127.0.0.1:8788`. How to run it, compare Sonnet and Haiku, try it
for free on a stub, and add a case: [`evals/README.md`](evals/README.md).
CI runs it (`.github/workflows/chat-evals.yml`) once the repository
variable `CHAT_EVALS` is `true`.

## Endpoints

- `POST /ask`, JSON `{q, state?}`: the answer stream, continuing a
  conversation (see "Conversations").
- `GET /budget` with `authorization: Bearer <BUDGET_READ_TOKEN>`: today's
  `{spentUsd, capUsd}`; a 404 otherwise.
