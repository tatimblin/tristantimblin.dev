# /chat for real: the plan

The `/chat` page and the `/ask` Worker work as a proof of concept: two tools,
one bare widget shape, one question at a time. This plan rebuilds them into a
conversational base that grows by adding **capabilities** (a data source, the
tools over it, and the widgets that show it), on two **surfaces** (the web
page, and SSH) that share one core.

The reasoning behind each decision, with sources, is in `docs/research/`:
`core-audit.md` (what exists, file by file), `widget-ui.md`, `surfaces.md`,
`agent-and-tools.md`. Written 2026-12-12.

## What the POC gets right, and keeps

- **One core, many surfaces.** `ask()` streams surface-neutral NDJSON events;
  the Worker, the in-page fallback and tests all run the same code with
  injected `Sources`. This is the seam everything below builds on.
- **Suggestions skip the model.** Clicking a suggestion or a heading phrase
  runs a fixed tool call: free, instant, works with the AI off.
- **Template sentences as the fallback voice**, and **the number check**:
  a reply that states a number not in the tool results is replaced by the
  template. Both generalize rather than go away.
- **The Claude settings:** `claude-sonnet-5-5`, `effort: "low"`, strict tools,
  `fallbacks: "default"` (beta `server-side-fallback-2026-07-01`),
  `maxRetries: 0`, today's date in the user turn.
- **Ops:** the per-IP rate limit, the CORS allowlist, the 200-character cap,
  the `AI_ENABLED` switch.

## What has to change, and why

| POC | Problem | Becomes |
|---|---|---|
| `ToolName` union, `if rides … else music` switches, `STICKERS`/`KNOWS`/`SUGGESTIONS` lists | One new data source is ~17 edits in 14 files | A **capability registry**: one file per data source |
| Pick tools, then write one line | No conversation, no follow-up, no "compare October and November" (calls dedupe by name) | A **streaming tool loop** with history |
| `GET /ask?q=` | Stateless; can't carry history; timeouts don't cancel the model call | `POST /ask` with a **signed transcript**; abort threads through to the API |
| One `{title, value, caption, items}` widget | Can't show a calendar, posters, a chart; nothing for SSH or screen readers | **Widget kinds**, each with DOM, ANSI and required plain-text renderers |
| DOM pinned over blank xterm rows; text pre-wrapped to `cols` | Breaks on resize, invisible to screen readers, poor on mobile | A **DOM transcript** styled as a terminal |
| Bike CSV bundled at Worker deploy; CI never deploys the Worker | The Worker's data is older than the page's | The Worker **reads the site's published data**; CI deploys the Worker |
| Spend capped only by the Console | One person rotating IPs can drain the month | A **daily budget** in a Durable Object, plus the Console limit |
| Tool lines keep raw `ESC` | Safe only while args are enums | One **sanitizer** for every string a surface prints |

## The target

```
worker/src/
  core/
    events.ts       protocol v2: ids, update in place, actions (zod)
    capability.ts   Capability, Suggestion, ToolContext, defineRegistry
    converse.ts     the loop: async function* converse(turn, deps) → events
    transcript.ts   compact turn records ⇄ Anthropic messages; HMAC sign/verify
    grounding.ts    numbersCheck, generalized to names/titles/URLs, per sentence
    prompt.ts       frozen first-person system prompt + voice examples
    sanitize.ts     control/C1/bidi stripping for every printed string
  capabilities/     bike-rides, now-playing, profile, posts, github, sites, …
  widgets/          stat, list, sparkline, bars, media, card, timeline: schema + text + ansi
  ai/claude.ts      ModelClient over @anthropic-ai/sdk beta.messages.stream
  budget.ts         the daily-budget Durable Object
  handler.ts        POST /ask, GET /opening
src/chat/           web surface: DOM transcript, input line, DOM widget renderers (DS components)
ssh/                SSH surface: ssh2 server, ANSI renderers, calls the Worker
```

### A capability is one module

```ts
export const bikeRides = defineCapability({
  name: "bike_rides",
  topic: "my bike rides",                 // help text and heading links
  description: "…when to call it, what it returns, the data's range…",
  input: z.object({
    month: z.string().regex(/^\d{4}-\d{2}$/).or(z.literal("all")),
    view: z.enum(["total", "by_day", "chart"]).default("total"),  // presentation: the model picks
  }).strict(),
  trust: "own",                            // "third-party" when results hold others' strings
  ttlSeconds: Infinity,
  run: (input, ctx) => …,                  // pure over ctx.sources
  toModel: (r) => …,                       // compact JSON the model sees, labelled by source
  facts: (r) => …,                         // what a reply may state (grounding)
  toText: (r, input) => …,                 // the template sentence
  toWidget: (r, input) => …,               // by input.view: stat, bars by day, or sparkline
  sticker: "wheel",
  suggestions: [{ id: "bike.lifetime", label: "how far have you biked?", input: { month: "all" } }],
  next: ["bike.last_month", "music.now"],
});
```

The registry derives everything that's hand-kept today: the tool list (sorted,
so it caches), the opening and help copy, suggestions, dispatch, and validation.

### A widget kind is one module

Each kind (`stat`, `list`, `sparkline`, `bars`, `media`, `card`, `timeline`)
has a zod schema, a `text(data)` fallback, and an `ansi(data, {width, color,
osc8, unicode}) → string[]`. DOM renderers register on the web side so the
Worker bundle stays DOM-free, and they're built from `@whois/design-system`
components. **Tools build widgets from data; the model never writes widget
specs.** It sees each widget's `text`.

### How the model shapes the interface without writing it

- **Presentation choices (from Phase 1).** A capability's input can include
  presentation fields, like `view: "total" | "by_day" | "chart"`. The model
  picks the one that fits the question; the tool still builds the widget from
  data. The fixed suggestions set them too.
- **`compose` (Phase 4).** Once there are three or more data sources, a
  `compose` tool lets the model arrange widgets tools already produced (side by
  side, a sequence, a caption tying them together) by their event ids. It
  shapes the layout; it can't put a value on screen. One `compose` event names
  the widget ids and an arrangement (`row`, `stack`, `compare`), and each
  surface lays it out (DOM grid, ANSI side by side or stacked by width).
- **Not model-written widgets.** No JSON layout trees from the model (A2UI,
  json-render style): every value on screen comes from a tool.

### Protocol v2

Every event has an `id`; an event with a seen id updates in place (a widget
goes `loading` → `ready`), the pattern of the Vercel AI SDK's stream parts.
Unknown types are ignored; an unknown `kind@v` renders its `text`. Headings,
suggestions and widget buttons share one `action` (`ask` a prompt, `open` a
link). Additive: `widget-patch` for live widgets (now playing), `limit` for
rate and budget refusals. Full sketch in `research/widget-ui.md` §5.

### The loop

A hand-written streaming loop (~150 lines) on the Anthropic SDK, not
AIChatAgent or the Vercel AI SDK: the site needs events between tool rounds,
checks on every sentence before it shows, and direct control of fallbacks and
cache breakpoints. At most 3 tool rounds; tools run concurrently and are
cached by TTL; the final text streams sentence by sentence through the
grounding check, falling back to templates. `decline` (off-topic, with fixed
copy) is a tool; follow-ups are derived from the tools that ran (Decision 5),
each one free and answerable. History is held by the client, HMAC-signed by the
Worker so a visitor can't forge earlier "Tristan" turns, capped at ~12 turns.
A Durable Object per conversation is a later option for resumable streams.

### Web: a DOM transcript

The page becomes a list of blocks styled as a terminal (prompt, typed
replies, tool lines, widgets, headings) with a real input line. It reflows on
resize, reads to screen readers, selects and scrolls natively on phones. The
look stays: monospace body, the prompt, the typing cadence, the dashed boxes.
xterm.js stays only as a dev preview of the ANSI renderers.

### SSH: self-hosted on the macbook-server

A TypeScript `ssh2` server in an unprivileged container: no shell, no files,
it calls `POST /ask` over HTTPS with a service token and the visitor's IP (so
the per-visitor limit holds) and prints the ANSI renderers. The box's real
sshd stays on LAN and Tailscale. Connection rate limits, session caps, idle
and hard timeouts, and a host key on a volume.

**It answers on `ssh tristantimblin.dev`.** The apex must stay proxied for
Pages, so SSH has to come through Cloudflare's edge, which carries it only
with **Spectrum**: a paid add-on on the zone's Pro or Business plan (one SSH
app), not part of Workers Paid, and not on Free
(developers.cloudflare.com/spectrum/protocols-per-plan, checked 2026-12-12).
On Pro the origin must be an IP: the home box's public IP, kept current in
the Spectrum app by a small script calling the Cloudflare API when it
changes. The eero forwards the port to the container; the ISP must give a
public IP (no CGNAT). Spectrum hides the home IP from visitors. (Spectrum in
front of a Tunnel, "private origins", is in beta and would avoid the port
forward and CGNAT; check whether Pro gets it before setting this up.)
Workers can't take public inbound TCP yet (their `connect()` handler only
accepts connections forwarded from another Worker), so a Worker can't be
the SSH server.

### Cost and limits

- Claude Console: separate dev and prod workspaces, each with a monthly spend
  limit; prepaid credits with auto-reload off for a hard ceiling.
- Worker: per-IP rate limit, a daily spend budget in a Durable Object
  (reserve a turn's ceiling, settle its real cost), a turn cap per
  conversation, `max_tokens` per call (all in; README "Limits").
- Estimate: ~$0.01 per typed turn on Sonnet 5.5, ~$0.0005 on Haiku 5.5.
  Evals decide which; one model for the whole loop.

### Evals

60–100 golden conversations against fixture data, scored by code (tool
choice, grounding, no forbidden claims) and an LLM judge (voice, helpful).
Run in CI with GitHub's identity token (no stored key) and before any prompt
or model change. ~$1–2 a run.

As built (item 15): 40 cases, scored by code only, against the real ride
log with expectations computed at run time; CI uses a stored key from a
separate, spend-limited Console workspace, behind the `CHAT_EVALS`
variable. About $0.50 a run on Sonnet 5.5. The judge and the move to
GitHub's identity token are still to come (`worker/evals/README.md`).

## Open source it builds on

- **Dependencies:** `@anthropic-ai/sdk` (the loop), `zod` v4 (tool inputs,
  widget data, events; `z.toJSONSchema` for tool definitions), `ssh2` (the
  SSH server), `string-width` (ANSI layout), `minisearch` or a small BM25
  (post search, built at build time).
- **Patterns copied, not installed:** Vercel AI SDK's stream parts (ids,
  update in place, typed tool states); json-render's catalog-plus-registry
  split, one zod spec feeding a DOM and a terminal renderer; MCP Apps' rule
  that every UI result carries text; asciichart and drawille for braille and
  block charts; Charm's Wish for SSH session limits and timeouts.
- **Considered and skipped:** the Vercel AI SDK and Cloudflare's
  `AIChatAgent` as the loop (they'd sit between us and fallbacks, cache
  breakpoints and per-sentence checks), A2UI and json-render as runtimes
  (model-composed layouts aren't wanted), AG-UI and CopilotKit (React app
  frameworks), MCP Apps iframes (no terminal story), Ink (a chat transcript
  is append-only lines), Go and Bubble Tea (one TypeScript codebase).

## Build order

Each numbered item is one commit, by a subagent, reviewed before the next.

**Phase 0: fix the POC** (done, on `feat/chat-foundation`)
sticker clipping, left edges, `ChatLayout`, `tests/chat.spec.ts`.

**Phase 1: foundation** (no visible change; done 2026-12-12)
1. Protocol v2 types and zod schemas; the page moved straight onto v2.
2. Capability registry with presentation fields; port `rides` and `now_playing`; derive the lists. Tests unchanged.
3. Widget kinds `stat` and `list` with `text` and `ansi`, snapshot-tested at 40/80/120 columns.
4. `sanitize.ts`: control, C1 and bidi stripping; every printed string goes through it.
5. Data freshness: the Worker reads the site's published data (cached), and CI can deploy the Worker (off until a repo variable turns it on).
6. Typed questions use Claude only; the Workers AI model path is removed.
7. Prompt caching: an explicit 5-minute breakpoint at the end of the system prompt (covering tools and system, so a question's second request reads what its first wrote), and each request's cache read and write tokens logged. Automatic caching of the conversation tail comes with multi-turn (12).

**Phase 2: the web transcript**
8. DOM transcript and input line replace xterm; reflow, a11y, mobile. (Done 2026-12-12: `src/chat/`, one renderer per widget kind in `src/chat/widgets/`; `widget-patch` applies in `blocks()`; xterm is out of the site's dependencies until the ANSI preview page needs it.)
9. DOM renderers for `stat` and `list` from DS components; stickers on widgets. (Done 2026-12-12: runtime twins in `theme/design-system/src/dom/`, kept in step by `tests/ds-dom.spec.ts`; style is honed at the end.)
10. `tests/chat.spec.ts` grows: resize, keyboard-only, screen-reader names. (Done 2026-12-12 through three `chat-validate` rounds: the spec covers these, and the workflow re-checks them each unit.)

**Phase 3: conversation**
11. `converse()` loop, streaming, sentence-level grounding (single turn). (Done 2026-12-12, not yet run against the live API: `worker/src/ai/converse.ts`; at most 3 tool rounds, the step after the last may only write, a 20s turn deadline and an 8s quiet limit per stream; widgets land before the words; tests run on a fake of the SDK stream, `ai/fake-stream.ts`.)
12. `POST /ask` with the signed transcript; multi-turn; abort cancels the model call. (Done 2026-12-12, not yet run against the live API: `core/transcript.ts` keeps each turn's question, tool rounds and the words shown, 6 turns / 24 KB, HMAC-signed with `CHAT_SIGNING_KEY`; `ai/history.ts` replays it without thinking blocks, a cache breakpoint on its last block; a `state` event before `done`, a `note` when a state is refused; the page keeps it in sessionStorage, `clear` drops it; rides gained `weeks_ago`; the request's signal and the stream's cancel abort the model stream.)
13. `profile`, `decline`, `suggest_followups`. (Done 2026-12-12, not yet run against the live API: `capabilities/profile.ts` holds the public facts the site publishes (name, role, statement, San Francisco, links), a closed `topic`, a `list` card, TODOs for what isn't published; a reply after it, or with no tool, must name nothing the sources don't (`ai/shared.ts` unknownNames: capitalised names, links, handles; lowercase claims aren't caught). `decline` is a strict tool with a reason; alone in its round it ends the turn with the shrug, and a step's words before any tool are held to its end, so a decline never shows model text. Follow-ups are derived, not model-written (Decision 5). Voice: a sentence giving Tristan's data as the visitor's ("Your lifetime total…") falls back to the template.)
14. Daily budget Durable Object, `limit` event, logging by conversation id (no IPs). (Done 2026-12-12, not yet run against the live API: `src/budget/`, a SQLite-backed `Budget` Durable Object, one global instance, keeps each UTC day's spend in micro-dollars against `DAILY_BUDGET_USD` ($2 by default); a typed turn reserves a $0.20 ceiling before the model and settles its real cost (a typed price table, `budget/pricing.ts`) after, unsettled reservations expire charged in full; the ledger is pure logic tested with bun (its SQL on bun:sqlite), not vitest-pool-workers, which the repo doesn't use. Refused, or with the object unreachable (fail closed), the turn gets a `limit` line and no model call; the rate limit and a 30-turn conversation cap (`reason: "turns"`, added to the protocol) answer the same way, and suggestions always answer. The signed state (v2) carries a random `cid` and the turn count; every turn's log line carries `cid` and `turn`, never IPs or questions; a `budget` line per turn. Optional `GET /budget` with `BUDGET_READ_TOKEN`. The Console spend limit stays the backstop.)
15. Golden-set evals in CI; Sonnet 5.5 vs Haiku 5.5 at low effort. (Done 2026-12-12. First live run, before the fixes: Sonnet 38/40 at $0.16 for 46 turns, Haiku 37/40 at $0.01; after them every failing case passed live on both. Details in `worker/evals/README.md`. `worker/evals/`, 40 cases (46 turns, single and multi-turn) graded by code only on each answer's NDJSON events: tools and arguments with alternatives, widgets, required and forbidden words, sentence count, how it was answered, no "Your …", and every figure grounded with the Worker's own check. Figures are worked out from the ride log at run time, never written down. `run.ts` asks a running Worker with the state across turns, paced for the rate limit, refusing a run over `--max-requests`, and reads cost and the serving model from wrangler's log; `CLAUDE_MODEL` (local dev only) puts a Worker on Haiku for the comparison. `stub.ts` runs the real handler on a scripted Claude: its oracle passes every case, a decline-everything brain only the declines. CI: `chat-evals.yml`, inert until `CHAT_EVALS` is `true`, with its own spend-limited `ANTHROPIC_API_KEY` secret. No LLM judge yet: voice and helpfulness beyond what code can see are still read by hand.)

**Phase 4: enrichment** (one capability per commit, each with its widget kind)
Data jobs and storage are not built here: the `tristantimblin-data` Worker
(D1, `data/`, owned by the Actions-to-Workers migration) collects each source
and exposes narrow read tools. A /chat capability wraps those tools over a
service binding, maps them to widgets and grounds the reply; it is added once
that source's branch is merged. Music first (live; PR #133), then github,
hevy, pageviews, volo and Bay Wheels as they land (rides then moves off the
published CSV). `posts` (search over posts and demos, with citations) and
`sites` are site content, not data jobs, and can be built here at any time.
(`posts` done 2026-12-12, not yet run against the live API:
`capabilities/posts.ts` over `src/data/posts.json`, an index written from
`src/content` at build (`bun run chat:posts`; drafts out, MDX stripped,
1.5 KB of opening prose a post), published at `/chat-data/posts.json` and
checked there against the site's collections, bundled in the Worker. A
deterministic search (stemmed terms, title > tags > description >
headings > excerpt, a floor and a share of the best, newest on a tie; no
minisearch or BM25: eleven entries), an honest nothing below it. `list@1`
already carried a link per row, so no new kind. A capability's `names`
flag holds a reply after it to its names, as the profile's was. "what
have you written lately?" joined the suggestions; "show me a demo" and
"what have you written about <tag>?" answer free and come back as
follow-ups. Five golden cases, `posts.*`. The system prompt's hand-written
lines are unchanged; its topic list (derived) gained "what he's written",
so the cache misses once.) (Reading a post done 2026-12-12: the model could
only restate a post's description, so the index now keeps each post's whole
prose as passages (200 to 700 characters, whole sentences, each with its
section's heading and anchor, as github-slugger slugs it for the site; 34 KB
for eleven entries), a `read_post` tool returns the top three for a
question, a `quote@1` card shows them linked to their sections (the DS's
Blockquote and Body got runtime twins), and quoted words in a reply must be
the passages' own. Four golden cases, `posts.about_latest`, `posts.plugin`,
`posts.how_it_works`, `posts.quote`.) (Articles first done 2026-12-12:
read_post ranked passages, so one strong sentence in an off-topic post won
over the post about the topic. Now `writing` ranks whole articles (fields by
term rarity, a phrase bonus, BM25 with coverage) and returns the top posts
whole plus the best lines across every post, a passing mention labelled;
the contents of every post ride in the cached system prompt so the model
can name a post whose words aren't the question's; `quote` shows a line
as a `quote@2` card only if it is that post's own words, refusing with a
reason the model can fix. A card's link reads the post as a sheet over the
chat (a real navigation with a view transition), and Back restores the chat.
Golden cases `writing.*`; the trap is `writing.trap`.)
`cursive` calls Tristan's Cursive MCP server from code (the capability
fetches, cleans and checks the results; the model never connects to it).
`compose` once three are in; tool search once there are 10+ tools.

**Phase 3b: MCP**: dropped (2026-12-12, not important).

**Phase 5: SSH**, once Spectrum is on the zone.

## Decisions

1. **DOM transcript over xterm** (decided 2026-12-12). xterm stays only as a
   dev preview of the ANSI renderers.
2. **Claude only for typed questions** (decided 2026-12-12); the Workers AI path
   goes. Suggestions never needed a model.
3. **Presentation choices and `compose`, not model-written layouts** (decided
   2026-12-12).
4. **Open: SSH's cost.** `ssh tristantimblin.dev` needs Cloudflare Pro plus the
   Spectrum add-on. Not needed until Phase 5.
5. **Follow-ups are derived, not a `suggest_followups` tool** (decided
   2026-12-12). Each capability's `followups(input, result)` offers
   suggestion ids or template questions with a slot ("how much did you ride
   in October 2026?", "… a week ago?"); the registry keeps only those that
   parse back, through the fast path, to exactly the call they offer, aren't
   what just ran, fit 60 characters, at most three, else the static
   suggestions. A model tool would cost output tokens on every turn, needs
   the model to remember it, and a tool call after the words turns the last
   step into a tool round to special-case; derived ones cost nothing, can't
   be steered by the question, and every one is free to click.
