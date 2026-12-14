# A. Core audit: `/chat` + `/ask` Worker (POC) vs agent-web's `<cursive-terminal>`

Worktree: `.claude/worktrees/chat-foundation` at `0fab5e6` (master). Paths are relative to it unless prefixed `agent-web/` (= `/Users/tristantimblin/repos/agent-web`). Line numbers are from the files as read.

---

## 1. Architecture as built

### 1.1 Surfaces and the shared core

```
browser /chat (chat.astro) ─ client.ts ─┬─ PUBLIC_ASK_URL set → fetch GET /ask?q= (NDJSON) ─→ Worker handler.ts ─→ core ask()
                                        └─ unset / Worker unreachable before first event → core ask() in-page (local.ts sources)
(planned) SSH server / MCP server ───────── same core, own Sources (events.ts:5-7, ask.ts:1-5)
```

- **Core** = `worker/src/core/{ask,events,write,format}.ts` + `worker/src/tools/*`. It is pure TS with no Worker APIs, so the page imports it directly across package boundaries: `src/terminal/client.ts:13-14`, `src/terminal/local.ts:5-8` (`../../worker/src/...`). The worker is not a workspace package (`package.json:5` workspaces = `theme/*` only), and `@anthropic-ai/sdk` lives in the **root** `package.json:18`, not `worker/package.json` (no deps there). Root `test:unit` includes `./worker` (`package.json:14`).
- **Data access is by `Sources`** (`ask.ts:18-21`): `{ rides(): RideRow[]; nowPlaying(): Promise<NowPlaying|null> }`. The Worker wires them in `handler.ts:74-79`: the CSV is bundled at deploy time (`index.ts:5`, the `Text` rule in `wrangler.jsonc:8`), and Spotify is read live. The page wires them in `local.ts:33-36`: the CSV is bundled at site build (`?raw`), and Spotify is read through `EventSource`.
- **Worker routes** (`handler.ts:107-122`): `GET /opening`, `GET /ask?q=`, OPTIONS, and 405/404 for anything else. CORS allow-list in `handler.ts:40-51`.
- **Fallback semantics** (`client.ts:294-315`): if the Worker fails before anything is drawn, the page answers locally with a dim note. If it fails partway, you get "(the answer broke off)". The in-page core has no model, so typed questions get `NOT_ON`.

### 1.2 Event protocol (`worker/src/core/events.ts`)

NDJSON with one JSON object per line (`encodeEvent` :72, `decodeEvents` :75-91). There are no ids, no version field, no turn/session id, and no `start` event.

| event | shape | producer | consumer |
|---|---|---|---|
| `tool` | `{name: ToolName, args: Record<string,string>}` (:53) | `ask.ts:187` | `client.ts:261-262`: dim `▸ name(k: v)` line via `render.ts:36-41` |
| `text` | `{text}` (:55) | `ask.ts:201`, `closing()` :159-163 | `client.ts:263-264`: hard-wrapped to `term.cols` and typed word by word |
| `widget` | `WidgetEvent {widget:"biking"\|"music", title, value, caption?, items?:{label,value}[], href?}` (:26-34) | `write.ts:39-66` | `client.ts:57-86` builds DOM, pinned via `pin()` :186-209 |
| `heading` | `{parts: (string \| {text, ask})[]}` (:46-49) | `ask.ts:86-104` (static constants) | `client.ts:92-115, 232-242`: big text, clickable phrases that call `run(ask)` |
| `doodle` | `{name}` (:60) | `ask.ts:207-211` | `client.ts:219-229`: `<img src=/stickers/<name>.svg>` on the last widget |
| `suggest` | `{questions: string[]}` (:62) | `closing()` :161, `opening()` :148 | `client.ts:244-253`: buttons in the footer `<nav>` |
| `error` | `{text}` (:64) | **only** `handler.ts:62` (a stream exception). The core never emits it | `client.ts:271-272` |
| `done` | `{}` (:66) | everywhere | no-op (`client.ts:275`) |

Notes:
- `tool` carries raw args, not a display summary. agent-web sends a server-rendered `summary` instead (`agent-web/bin/demo-agent/src/tools.ts:235`).
- Ordering is implicit: `doodle` must follow the `widget` it decorates (`client.ts:210-221`, "last box drawn").
- `heading` + `text` + `suggest` is enforced only by convention (comment at `ask.ts:67-75`, tests at `ask.test.ts:74-101`).

### 1.3 `ask()` flow (`ask.ts:165-214`)

1. Trim to 200 chars (`MAX_QUESTION` :52).
2. **Suggestion routing**: `suggestionStep()` (:117-130) runs a `switch` over `normal(SUGGESTIONS[i])` by array index and returns fixed `ToolCall[]` or `"help"`. An empty question maps to help (:170).
3. If it is not a suggestion and there is no model, the answer is `closing(opts.unavailable ?? NOT_ON)` (:173). Rate-limited visitors arrive here too via `unavailable: SLOW_DOWN` (`handler.ts:120`).
4. **Model pick**: `opts.model(q, today)` under `within(PICK_MS=8000)` (:176). A throw or timeout yields `NO_ANSWER` (:178).
5. A `help` step gives `HELP_HEADING` + `HELP`. `none` or empty calls give `SHRUG_HEADING` + `SHRUG` (:182-183).
6. **Run tools sequentially** (:186-193): emit `tool`, then `run()` (:152-156, an `if rides … else now_playing`). A throw turns into `{result:null}`.
7. **Write**: the fallback is `results.map(toolText).join(" ")` (:194). `step.write(results, fallback)` runs under `WRITE_MS=8000` (:197), and null, a throw or a timeout falls back to the template.
8. Emit `text`, then each `toolWidget(r)`, then the first matching `STICKERS[r.name]` once (:202-212), then `done`. **No `suggest` follows a tool answer.** Only `closing()` emits suggestions, so after a data answer the footer keeps the previous set.

### 1.4 Model abstraction

`type Model = (question, today) => Promise<ModelStep>` (`ask.ts:34`). `ModelStep = {kind:"tools", calls, write(results, fallback)} | {kind:"help"} | {kind:"none"}` (:26-29). The two phases are modelled as one function returning a closure. There is no history parameter, no streaming and no multi-round loop.

- **Claude** (`ai/claude.ts`): `claude-sonnet-5-5` (:23), via `client.beta.messages.create` with an 8 s timeout and no retries (:30-33). Call 1 sends the system prompt plus three strict tools `rides{month: enum["all", …18 months]}`, `about{}` and `now_playing{}` (:45-78), with `effort: low` and the server-side fallback beta (:108-113). `about` is a pseudo-tool that maps to `help` (:127). Text written alongside tool calls is dropped (:119-121). Tool calls are **deduped by name** (:125), so "compare Oct and Nov" cannot happen. Call 2 replays `[user, assistant, tool_results]`, where each tool result is `{summary: toolText(r), data}` (:132-145). `usable()` (:87-92) rejects refusals, `max_tokens` stops, anything over 600 chars, and numbers that fail `numbersCheck`.
- **Workers AI** (`ai/workers-ai.ts`): Clef-flash acts as a *choice classifier* with criteria `rides | now_playing | both | help | none` and a separate `month` choice (:50-91). Confidence under 0.5 maps to `none` (:83). Gemma 4 26B then writes from `{question, results JSON, draft}` (:101-125).
- **Selection** in `handler.ts:85-90`: `AI_ENABLED !== "true"` means no model at all. The provider is chosen by `AI_PROVIDER`.
- **Stale comments**: `ask.ts:31-32` and `workers-ai.ts:1` still call Workers AI "the default". It is Claude (`handler.ts:89`, `wrangler.jsonc:25`). `claude.ts:14-15` and `workers-ai.ts:15-16` say neither path has run against a live API.

### 1.5 Tools, widgets, stickers, suggestions: how they are wired

- **Tools**: plain functions in `worker/src/tools/biking.ts` (`parseRides`, `monthRides`, `rides` :40-93) and `music.ts` (`parseNowPlaying`, `firstEventData`, `readNowPlaying` with a 5 s timeout, :20-90). `biking.ts:1-5` admits it re-derives the homepage card's reading (`src/widgets/bike-stats/bike-stats.ts`). The logic is duplicated, not shared.
- **Text templates**: `write.ts:14-36` (`ridesText`, `musicText`, `toolText` ternary).
- **Widgets**: `write.ts:39-66` builds a `WidgetEvent` by `if (t.name === "rides") … else music`. The DOM is built generically in `client.ts:57-86`, and the rows are fixed by `render.ts:45` (`4 + (items ? 1 : 0)`).
- **Stickers**: allow-listed twice, as `STICKERS: Partial<Record<ToolName,string>> = {rides:"wheel"}` (`ask.ts:65`) and `new Set(["wheel"])` (`client.ts:20`), plus the asset `public/stickers/wheel.svg`. CSS: `chat.astro:143-218`.
- **Suggestions**: the `SUGGESTIONS` string array (`ask.ts:45-50`) is **both** the UI label **and** the routing key, matched by exact normalised text through positional `SUGGESTIONS[0..3]` (:118-126). `isSuggestion` (:133) evaluates with a dummy date. The opening and heading links (`KNOWS` :78-83) must repeat suggestion strings verbatim to stay free (tests at `ask.test.ts:139-149`).

### 1.6 Guards

| guard | where | notes |
|---|---|---|
| Question length 200 | `ask.ts:52, 166`; `handler.ts:118` (413); `client.ts:366` | |
| Fencing | `ai/shared.ts:19-20` | strips `<<<`/`>>>` and wraps the question in markers |
| Number/date check | `ai/shared.ts:64-78` | every digit-number in the reply must appear in tool JSON, the fallback or today (with rounding variants); dates are matched by month/day/year. Spelled-out numbers, names, titles and claims are **not** checked |
| Reply length 600 | `ai/shared.ts:15` | |
| Only tools speak | `claude.ts:7-12, 119-127` | off-topic gets a fixed shrug; the model never free-answers |
| Rate limit | `handler.ts:97-105`; `wrangler.jsonc:14` | 10/min per IP, per location; **fails open** on binding error (:102-104); suggestions exempt (:98) |
| Timeouts | `PICK_MS`/`WRITE_MS` 8 s (`ask.ts:56-57`); Anthropic client 8 s (`claude.ts:31`); Spotify 5 s (`music.ts:62`); page 30 s (`client.ts:23`) | `within()` (`ask.ts:136-142`) **does not abort** the underlying request; it keeps running and billing. No request-signal plumbing like agent-web's `signal` |
| Spend | none in code | relies on the Claude Console workspace cap or an AI Gateway (README:59-61). agent-web has a fail-closed `DemoBudget` DO (`agent-web/bin/demo-agent/README.md` "Budget") |
| Terminal injection | `client.ts:26, 262-272` | `CONTROL` strips C0 + DEL + 0x9B only. **Tool lines keep every `\x1b`** (`replace(CONTROL, c => c === "\x1b" ? c : "")`, :262), *including ESC inside `args` values*. That is safe today only because args are enum/regex-validated (`claude.ts:94-99`). A future free-text arg (a search query) would allow ANSI injection. No C1/bidi stripping (agent-web does both: `agent-web/bin/demo-agent/src/sanitize.ts`, `packages/cursive-terminal/src/sanitize.ts`) |
| Widget DOM | `client.ts:57-86` | textContent only; `safeHref` allows https only (`render.ts:48-55`) |

---

## 2. Where it is a POC (concrete)

### 2.1 Closed unions and switches
- `ToolName = "rides" | "now_playing"` (`events.ts:9`), `WidgetEvent.widget: "biking" | "music"` (`events.ts:28`), `ToolResult` union (`write.ts:10-12`), and `Sources` with named fields (`ask.ts:18-21`).
- Binary dispatch that silently defaults: `run()` (`ask.ts:153-155`, anything not `rides` is treated as now_playing), `toolText` (`write.ts:36`), `toolWidget` (`write.ts:40` / else-music), `toCall` (`claude.ts:94-99`), and the Workers AI router's `both` criterion (`workers-ai.ts:67, 88-89`, which grows combinatorially with tool count).
- The positional suggestion `switch` (`ask.ts:117-130`).

### 2.2 Single-shot, stateless Q&A
- `Model(question, today)` carries no history (`ask.ts:34`), and `GET /ask?q=` has no body or session (`handler.ts:117`). The client keeps no transcript or turns (`client.ts`), and has no ↑/↓ input history. "What about October?" after a rides answer cannot work.
- There is one pick and one write: no tool-result-driven second round (for example, list posts → open one) and no parallel tool runs (`ask.ts:186`, sequential `await`).
- Questions travel in the URL query (logs, referrers, caches; no POST).

### 2.3 The model is allowed to write one line only
- The prompts hard-cap at "one or two short sentences" (`claude.ts:41`, `workers-ai.ts:38`) with a 600-char limit. Fine for stats, but it cannot work for "what has he written about agents?", where the answer is text-heavy and the grounding is prose, not numbers. `numbersCheck` is the only factual guard, so it offers nothing for name or title fabrication.

### 2.4 Widgets are one bare shape
- `{title, value, caption, items}` (`events.ts:23-34`). A GitHub calendar, a poster strip, a Volo record table or a Hevy muscle figure cannot be expressed. The comment admits it (:23-25). There is no fallback text in the event for non-DOM surfaces (SSH, screen readers): only `title`/`value` could be reused.
- Row height is guessed from item count (`render.ts:45`), not measured. Long values are ellipsized (`chat.astro:162-176`).
- The homepage already has rich, tested renderers for every one of these (`src/widgets/*`), but they are Astro + build-time data and are not reusable from the terminal as-is.

### 2.5 Terminal layout: pre-wrapped text and the decoration hack
- Text is hard-wrapped to `term.cols` *at write time* with explicit `\r\n` (`client.ts:172-180, 264`; `render.ts:16-33`). `fit.fit()` on resize (`client.ts:145-152`) changes cols, but earlier lines keep their breaks and so mis-wrap after a rotate or resize. agent-web does the same (`agent-web/packages/cursive-terminal/src/element.ts:279-293`), so neither project has solved it.
- Widgets and headings: `pin()` writes N blank rows, registers an xterm decoration (`allowProposedApi`, `client.ts:137, 186-209`), then manually re-positions and shows/hides it in `onRender` because xterm hides a decoration once its first row scrolls off (:198-207). Heading rows are measured once off-screen (:232-242). After a width change, the heading's height changes but its reserved rows don't, so it overlaps or leaves gaps. `deco.width = term.cols` at registration while `el.style.width = screen.clientWidth` is set on render.
- The sticker relies on `overflow: visible` on the decoration (`chat.astro:143-146`) and the "last box drawn" closure (`client.ts:211-229`).
- `screenReaderMode: true` (`client.ts:138`), but the DOM widgets live inside xterm's decoration layer. There are no live regions. Input is typed into xterm (`term.onData`, `client.ts:350-371`), which is poor on mobile keyboards. agent-web learned this: it uses a plain `<input>`, an aria-hidden xterm and status/alert live regions (`element.ts:16-18, 47-50`; `live.ts`).
- Input is dropped while `busy` (`client.ts:351`). There is no stop/abort button.
- xterm versions diverge: the site is on `@xterm/xterm ^5.5.0` (`package.json:29-30`), cursive-terminal on `^6.0.0`.

### 2.6 Styles
- All widget, heading and sticker CSS sits in `chat.astro:94-222` as `:global(...)` under `.terminal`, rather than in DS components or a per-widget file. It contains hardcoded magic values against the AGENTS.md token rule: `88px`/`64px` sticker (:189, 215), `max-width: 60ch`/`36em` (:152, 112), `clamp(20px, 3vw, 27px)` (:117), `rgb(0 0 0 / 0.18)` (:195), `font-weight: 500` (:172), `320ms cubic-bezier(...)` instead of `--duration-standard`/`--ease-standard` (:196). Each designed widget would add more to this one page file.
- The xterm theme is derived via canvas colour sniffing (`client.ts:29-55`). The cursive element exposes `--ct-*` variables instead (`element.ts:24-26`).

### 2.7 Copy and capability list hardcoded in N places
"two things" / bikes + music appear in: `ask.ts:78-106` (`KNOWS`, `OPENING`, `HELP_HEADING`, `HELP`, `SHRUG_HEADING`), `claude.ts:37`, `workers-ai.ts:62-69`, `chat.astro:4, 10`, `worker/README.md:9-13`, `client.ts:381-387` (the `whoami` intro).

### 2.8 Ops and data freshness inversion
- The Worker bundles `bike-stats.csv` **at Worker deploy** (`index.ts:1-5`), but nothing in CI deploys the Worker: `build-deploy.yml` deploys only Pages, and the README's deploy is manual (README:101-112). The nightly refreshes the CSV and redeploys the site, so the **in-page fallback is fresher than the Worker**. Every new bundled data source would inherit this.
- There is no Playwright spec for `/chat` (`tests/` has none) and no smoke check. There are about 71 unit tests across `worker/src` and `src/terminal/render.test.ts`.

### 2.9 Every edit needed to add one capability today (for example "GitHub activity")

| # | file:line | change |
|---|---|---|
| 1 | `worker/src/core/events.ts:9` | add to `ToolName` |
| 2 | `worker/src/core/events.ts:28` | add to `WidgetEvent.widget` |
| 3 | `worker/src/tools/github.ts` (new) | parse + compute (re-deriving `src/widgets/github/github.ts` again) |
| 4 | `worker/src/core/ask.ts:18-21` | add a `Sources` field |
| 5 | `worker/src/core/ask.ts:152-156` | `run()` restructure (the current else-branch would treat GitHub as music) |
| 6 | `worker/src/core/ask.ts:45-50, 117-130` | add a suggestion string + a positional `case` |
| 7 | `worker/src/core/ask.ts:65` | sticker mapping (if any) |
| 8 | `worker/src/core/ask.ts:78-106` | rewrite `KNOWS`/`OPENING`/`HELP`/`SHRUG` copy ("two things") |
| 9 | `worker/src/core/write.ts:10-12, 36, 39-66` | `ToolResult` member, text template, `toolText` ternary to switch, `toolWidget` branch |
| 10 | `worker/src/ai/claude.ts:37, 45-78, 94-99` | system prompt list, tool schema, `toCall` validator |
| 11 | `worker/src/ai/workers-ai.ts:63-69, 87-89` | router criteria (and every `both`-style combo) + call building |
| 12 | `worker/src/handler.ts:74-79` + `worker/src/index.ts:5` (+ `wrangler.jsonc` rules for non-JSON) | wire the Worker source + bundle the data |
| 13 | `src/terminal/local.ts:5-8, 33-36` | wire the in-page source |
| 14 | `src/terminal/client.ts:20` + `public/stickers/*.svg` | sticker allow-list + asset |
| 15 | `src/pages/chat.astro:135-222` (+ `render.ts:45` if the row count differs) | widget CSS |
| 16 | `src/pages/chat.astro:10`, `worker/README.md` | description and docs |
| 17 | `worker/src/core/ask.test.ts:11-25, 74-101, 139-149` | fixtures (`src()`), `picks` literal type, the `KNOWS` link list |

That is about 17 touch points across 14 files, about half of them hand-maintained parallel lists. AMC, Hevy, pageviews, Volo and writing would each repeat all of them. Writing would also break #9/#10's "one line + number check" model.

---

## 3. Data inventory

All `src/data/*` is committed to git, read at **site build** and bundled. Freshness here means "as of the last nightly", not live.

| source | file / feed | writer / cadence | shape (as of 2026-12-12) | chat suitability |
|---|---|---|---|---|
| **Bay Wheels** | `src/data/bike-stats.csv` (119 lines, 2025-11-22 → 2026-12-12) | nightly.yml BayWheels steps (private `tatimblin/baywheels-stats` action), daily 14:00 UTC | `date,rides,distance,duration`, each row a **lifetime total** as of that day | **In use.** Good for lifetime totals, months, weeks and speed. Derivations exist twice (`worker/src/tools/biking.ts`, `src/widgets/bike-stats/bike-stats.ts:56-149`). The tool description says "starts in late 2025" (`claude.ts:50`), which is correct. |
| **Spotify now playing** | live SSE `https://spotify-stream-player-…run.app/` (`music.ts:7`; also `src/widgets/now-playing/config.ts`) | live | JSON snapshot `{track, artists, album?, url?, playing, destroy?}` | **In use.** Live, one read, 5 s timeout. No history and no top tracks. |
| **GitHub** | `src/data/github.json` | `tools/github-stats/fetch.mjs` (GraphQL, `GH_PAT`), nightly | `{updated, username, stars:38, days:[[date, contributions, projectIdx]]×733, repos:[{name,url,lang}]×20, dayLanguages:{date:{lang:n}}×230, languageColors, upstream:[{date,repo,number,url}]×5}` | **High.** Questions like "what has he been coding / which languages / last 2 years / upstream PRs". Derivations exist in `src/widgets/github/github.ts:77 getGithubStats, :205 cardModel`. Repos have **no descriptions**, so "what is X" needs another source. |
| **AMC A-List** | `src/data/amc.json` (+ `amc-films.json`) | `.github/workflows/amc.yml` on the homelab self-hosted runner (Cinemoo CSV), daily 13:00 UTC; poster/genre enrich via `tools/amc/{enrich,posters}.mjs` (TMDB) | `amc.json`: `{updated, movies:[{name, theatre, date, time, day, iso, start, id, poster}]×123}` from 2018-12-25 to 2026-11-21. `amc-films.json`: slug → `{title, imdb_id, primary_genre, tmdb_id, tmdb_poster}` | **High** ("last movie", "favourite theatre", "how many this year", genres). `updated` is 2026-11-21, **3 weeks stale** (homelab runner dependency), so a chat answer must surface `asOf`. Derivation in `src/widgets/amc/amc.ts:114 buildFilms, :136 getFilms`. Posters are hotlinked from TMDB, which would be nice in a widget. No ratings or opinions. |
| **Hevy** | `src/data/hevy.json` | `tools/hevy/fetch.mjs` (`HEVY_API_KEY`), nightly | `{username, profileUrl, weeks:[{from,to,elapsed,effort,before,hit,planned,plan}]×8, days:[{muscle: heat}]×53}`. **`days` is positional** (from `weeks[0].from`), with no dates, no exercises, no weights, and deliberately no times of day (`tools/hevy/lib.mjs` privacy note) | **Medium**: "did he lift this week / consistency / which muscles". Thin: 8 weeks only, no PRs or exercise names. Derivations in `src/widgets/hevy/hevy.ts`. |
| **Volo** | `src/data/volo.json` | `tools/volo/fetch.mjs`, nightly but **only Wed/Thu UTC** | `{updated, username, seasons:[{id, sport, seasonLabel, seasonOrder, startDate, timezone, status, team:{name,color}, record:{wins,losses,ties,pointsFor,pointsAgainst,differential,rank,teams}, seed, champion, games:[{startTime, opponent, opponentRank, playoff, round, week, result, for, against, forfeit}]}]×14` (11 Softball, 3 Volleyball, since 2021) | **High** and structured ("how's softball going", "next game", "record", "won a title?"). Helpers in `src/widgets/volo/volo.ts:136-287` (`getVoloSeasons`, `currentSeasonIndex`, `nextGameIndex`, `formatTally`, `seasonMedal`). Future games carry times, so be careful about publishing schedule/location if privacy matters. |
| **Page views** | `src/data/pageviews.json` | `tools/pageviews/fetch.mjs` (GoatCounter), nightly, 45-day merge | `{updated, source, code, metric:"visitors", days:[{date,visitors}]×135, pathDays:[{date,path,visitors}]×48, paths:{path:{reads,recent}}×11}` | **Medium/low** ("what's popular", "how many read X"). **Policy: counts under 10 are not shown** (AGENTS.md "Page views"), so the tool must apply the same floor, which `src/lib/pageviews.ts` and `src/widgets/readers/readers.ts:32` encode. |
| **Webography** | `src/data/sites.json` | hand-edited | `{sites:[{title, company, url, icon, year, desc}]×52}` | **High** for "what has he built / where has he worked": a curated, factual, linkable list (Cursive 2026 …). Read by `src/components/SiteIndex.astro`. |
| **Life clips** | `src/data/video-clips.json` | hand-edited | `[{src, description, location, date, alt}]×28` (for example "Joined Fisker", SF, April 2023) | **Medium**: a timeline of life events and places. Video `src` resolves via `media()`, so a widget could show a still. |
| **Embeds / media** | `src/data/embeds.json`, `media.json` | hand / `bun run media:push` | demo → module host/version; logical name → hashed R2 key | Infrastructure. Useful only to deep-link or launch a demo from chat. |
| **Cursive reviews** | live, via agent-web `demo-agent` / MCP (`tristan` profile; homepage `src/widgets/cursive/Cursive.astro:58`) | live, ATProto | JSON-LD reviews/recipes/articles pinned to Tristan's DID (`agent-web/bin/demo-agent/src/profiles.ts:58-62, 98-110`) | **High** for "where has he eaten / what would he skip", and already a working agent. Reachable from `/chat` by delegating to the same endpoint or MCP. Origins are already allowed (`agent-web/bin/demo-agent/wrangler.toml:129, 216`). |

**Content collections** (`src/content.config.ts:6-122`):
- `txt` posts (7): `asserting-on-agent-behavior` (2026-02-02, 625 words), `mega-desk` (2025-04-06, 983), `no-honey-we-have-a-dashboard-at-home` (2023-05-22, 1,390), `subhumans` (2026-10-13, 950), `tahoe-mountain-hair` (2025-06-13, 362), `webography` (2026-06-01, 35; really a wrapper for `sites.json`), `why-i-joined-fisker` (2023-11-15, 1,082). The frontmatter has `title`, `date`, `category`, `tags`, an **`excerpt`** (one-sentence summary, ideal for a "posts" tool), `cta`, `draft`.
- `demos` (4): ball-sort-game, meet-lolla, sutro, trie-autocomplete. The frontmatter has `title`, a one-line `description`, `date`, `tags`, `embed`, `notes`, `credits`.
- `src/pages/feed.json.ts:34-68` already renders every item to `content_html` with a `summary`. That is a ready, build-time full-text corpus (about 5.4k words total, small enough to put **whole** in a prompt; no retrieval needed). `src/lib/posts.ts:13-17` (`getPosts`, `getDemos`) is the typed accessor.
- `src/pages/about.astro` holds a short bio statement (prose in markup, not data).

**Implication for the data plane:** every data source above is a build-time JSON in the site. The cheapest consistent way for the Worker to read them is from what the **site** publishes, for example a build-generated `/data/chat/*.json` (or `feed.json`) fetched by the Worker with caching, or the nightly also running `wrangler deploy` for the Worker. Bundling into the Worker (the current approach) leaves it stale.

---

## 4. Extension seams: a capability registry derived from the current code

### 4.1 Capability module (one file per capability, `core/capabilities/<id>.ts`)

```ts
interface Capability<Args, Data, Result> {
  id: string;                                   // "rides", "github", "amc", "posts"
  // ── model-facing ─────────────────────────────
  tool: {
    description: string;                        // replaces claude.ts tools(), workers-ai criteria
    input: JsonSchema | ((ctx: {today: string}) => JsonSchema); // month enums need today (shared.ts recentMonths)
    parse(raw: unknown): Args | null;           // replaces claude.ts toCall; null = reject
    summary(args: Args): string;                // display line for the `tool` event (agent-web describeCall)
  };
  knows: { phrase: string; ask: string };       // feeds KNOWS / OPENING / HELP / SYSTEM "you know about…"
  // ── data ─────────────────────────────────────
  source: SourceSpec<Data>;                     // {kind:"site-json", path:"/data/chat/github.json"} | {kind:"live", read(fetch)}
  run(data: Data, args: Args, ctx): Result | null;  // pure; shared with src/widgets/* derivations
  asOf?(data: Data): string;                    // freshness to show and to tell the model
  // ── output ───────────────────────────────────
  text(result: Result, args: Args): string;     // template sentence (write.ts)
  grounding(result: Result): string[];          // what numbersCheck may cite (today: JSON.stringify)
  widget?(result: Result, args: Args): WidgetSpec | null;
  sticker?: string | ((r: Result) => string | null);
  suggestions?: { label: string; call: Args | ((today: string) => Args) }[];  // id-keyed, not label-matched
  limits?: { maxResultChars?: number; minCount?: number };     // e.g. pageviews' <10 floor
}
```

### 4.2 Registry and what it replaces

```ts
export const CAPABILITIES = [rides, nowPlaying, github, amc, hevy, volo, readers, posts, sites, cursiveFood] as const;
type ToolName = (typeof CAPABILITIES)[number]["id"];  // replaces events.ts:9
```

Derived from the list instead of hand-kept:
- `ToolName`, `ToolResult` (`events.ts:9`, `write.ts:10-12`), `run` (`ask.ts:152`), `toolText`, `toolWidget` (`write.ts:36-66`) become generic lookups by `call.name`. An unknown name is an error, not music.
- `Sources` (`ask.ts:18-21`) becomes a single `SourceResolver` per surface (Worker: fetch site JSON with cache, plus live; page: bundled/import; SSH: filesystem). It is keyed by `source.kind`, not one field per tool.
- `SUGGESTIONS` + `suggestionStep` (`ask.ts:45-130`): suggestions carry `{id, label, capability, args}`. The client sends the **id** (`/ask?suggest=rides.lifetime`), not text to be re-matched. `isSuggestion` goes away, the rate-limit exemption keys off the id, and labels are free to change.
- `KNOWS`/`OPENING`/`HELP`/`SHRUG` (`ask.ts:78-106`), `claude.ts SYSTEM:37`, and `chat.astro:10` are generated from `knows` (a "persona" module holds the voice).
- Claude `tools()` and `toCall()` (`claude.ts:45-99`) map over `CAPABILITIES`. Workers AI should move off Clef-flash choice criteria (they do not scale past 2-3 tools: see `both`) to the same function-calling shape agent-web uses (`agent-web/bin/demo-agent/src/agent.ts:119-173`) if it is kept at all.
- `STICKERS` in two places (`ask.ts:65`, `client.ts:20`) become `capability.sticker` plus a client asset manifest checked by a test against `public/stickers/`.

### 4.3 Widget spec: primitives, not per-capability unions

Replace `widget: "biking" | "music"` with a small set of **renderer kinds**, each with typed data and a mandatory text fallback:

```ts
type WidgetSpec =
  | { kind: "stat";   title; value; caption?; items? }             // today's bare box
  | { kind: "list";   title; rows: {label, value?, href?}[] }        // posts, repos, Volo games
  | { kind: "posters"; title; items: {title, img, href?, caption?}[] } // AMC
  | { kind: "series"; title; points: number[]; labels? }             // GitHub days, readers, bike week
  | { kind: "card";   title; body; href?; img? };                    // a post / demo / site
// on the wire: {type:"widget", id, capability, spec: WidgetSpec, alt: string}
```

The client keeps a `renderers: Record<kind, (spec) => HTMLElement>` map whose styles live beside each renderer (or as DS components, per AGENTS.md gate #4) rather than in `chat.astro`. Rows are measured from the rendered element and **re-measured on resize** (a `ResizeObserver` on the decoration content updating the reserved rows), or widgets are moved out of xterm entirely (see 4.5). `alt` serves SSH and screen readers.

### 4.4 Protocol v2 (additive to today's NDJSON)

- Add `{type:"start", v:2, turn}` and `{type:"done", usage?, asOf?}`. Give `widget` an `id` so `doodle` can target `{widget: id}` instead of "the last box".
- `tool` carries a server-rendered `summary` (the agent-web model), with args sanitized server-side.
- `suggest` carries `{id, label}[]`, and every answer ends with one, not only `closing()`.
- Add `limit` (rate/budget, distinct from `error`), which the core emits itself. Today `error` is never emitted by the core.
- Make `text` markdown-lite (bold, links) so post/repo answers can link, rendered as OSC 8 like `agent-web/packages/cursive-terminal/src/ansi.ts:38-41`.
- Move to `POST /ask {message, history: Turn[≤4], suggest?}` like agent-web's `/chat` body (`element.ts:418`), keeping GET for `/opening`.

### 4.5 Model / loop seam

Replace `Model = (q, today) => ModelStep` with an agent loop over `CAPABILITIES`: messages + history, up to N rounds, parallel tool calls, per-call allow-listing at execution, result trimming and an input budget. The reference is `agent-web/bin/demo-agent/src/agent.ts:64-204` (`MAX_TOOL_ROUNDS`, `MAX_HISTORY`, `fitMessages`, `tool_choice: required` on round 0). Keep this site's two distinctive guards as **post-processors** on the final text: the number check, extended to a pluggable `grounding` check per capability, and the template fallback. Thread an `AbortSignal` through `within()` so timeouts actually cancel model calls.

### 4.6 What to reuse or unify from agent-web

| agent-web piece | where | reuse in /chat |
|---|---|---|
| Profiles (server-decided prompt, tool allowlist, forced args; the client sends only an id) | `bin/demo-agent/src/profiles.ts:13-120` | the persona/steering layer. `/chat` already is one profile: "uploaded Tristan" |
| Agent loop with rounds/history/budgets | `bin/demo-agent/src/agent.ts` | the replacement for single-shot `ask()` (provider-neutral shape; it is Workers AI OpenAI-style today) |
| Grounded args (`sanitizeArgs`: filter values must appear in the visitor's words) | `profiles.ts`, README "Search filters" | the same idea for free-text args (post search, film names) |
| `DemoBudget` DO (reserve/settle, fail closed) | `src/budget-do.ts`, `src/budget.ts` | if `/chat` uses Workers AI. Claude has no neuron metering, but the reserve/settle shape fits token cost too |
| Sanitizers (C0/C1/bidi, both ends) | `bin/demo-agent/src/sanitize.ts`, `packages/cursive-terminal/src/sanitize.ts` | replaces `client.ts:26`'s partial `CONTROL` and the ESC pass-through |
| Plain `<input>` + aria-hidden xterm + live regions + stop button + ↑/↓ history + lazy xterm import | `packages/cursive-terminal/src/element.ts:16-60, 170-250`; `live.ts` | the input/a11y half of the terminal |
| Markdown→ANSI, OSC 8 links | `packages/cursive-terminal/src/ansi.ts` | text events that can link |
| `--ct-*` theming, `cursive-usage` event | `element.ts:24-36`; `src/widgets/cursive/cursive.ts` | the theming seam |
| SSE reader | `packages/cursive-terminal/src/sse.ts` | NDJSON vs SSE is a wash. Pick one for both; SSE adds event names and reconnection semantics |

**The gap in both:** neither renders DOM widgets. Cursive is text-only, and `/chat`'s widget/heading/doodle/decoration machinery is the novel part. A unified "terminal element" would be cursive-terminal's shell (input, a11y, sanitize, theming, lazy load) plus `/chat`'s block-pinning, with a widget renderer registry plugged in by the host. Both hard-wrap at `cols` (`agent-web element.ts:293`; `client.ts:264`), so whoever unifies should keep a logical transcript (events) and **re-render on resize** rather than rely on xterm reflow. The cheapest data unification is a `cursiveFood` capability in `/chat` that calls the existing agent (or its MCP with the `tristan` profile's author pin), instead of re-implementing review search.

### 4.7 Smaller cleanups to fold in
- Share derivations between `src/widgets/*/*.ts` (build-time) and the chat tools. Today `biking.ts` duplicates `bike-stats.ts`, and `format.ts` duplicates `src/lib/format.ts` `MONTHS`. The pure functions should take data as an argument (most already do: `getGithubStats(raw)`, `getReaderStats(raw)`) so the Worker can pass fetched JSON.
- Make `worker/` a workspace package (or move the core to `packages/chat-core`) and drop the `../../worker/src` imports from `src/terminal`.
- Fix the stale "Workers AI is the default" comments (`ask.ts:31-32`, `workers-ai.ts:1`).
- Add a `/chat` Playwright spec using the stubbing pattern in `tests/fixtures/test.ts` (stub the Spotify SSE and the Worker).
- CI should deploy the Worker (or the Worker should stop bundling data).
