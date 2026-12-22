# AGENTS.md

Guidance for AI agents working in this repo.

## Repo layout

- **`src/`** — the Astro site (static output). Pages in `src/pages/`, shared
  shell in `src/layouts/Layout.astro` (the blog's in `BlogLayout` /
  `PostLayout`), global CSS in `src/styles/global.css`, posts as
  `src/content/txt/<slug>.mdx` with their images (`images/`) beside them,
  demos in `src/content/demos/` (schema and rules: `src/content.config.ts`).
  - `/` is the chat (`src/pages/index.astro`, client in `src/chat/`); see below.
  - **`src/2026/`** is the old homepage, frozen and served only at `/2026`
    (its README). Don't change it. No site code outside it imports from it
    (`tools/lint/sealed-2026.test.ts`); the nightly still refreshes its
    widgets' JSON in `src/2026/data/`.
  - Shared data lives in `src/data/` (pageviews, posts, `bike-stats.csv`, the
    media manifests, `embeds.json`, the chat's opening).
- **`theme/*`** — the site's look, as workspace packages (Bun workspaces,
  consumed as `@whois/*`, source exports, no build step):
  `@whois/design-system` (tokens + Astro/CSS components) and `wobble-text`, a
  Web Component.
- **`packages/domain`** — `@whois/domain`: what the site, the /ask Worker and
  the data Worker share (the tool answers' zod schemas, `IsoDay`, pure rules).
  `@whois/domain/time` is the one home for dates: `TIME_ZONE` (Pacific),
  `localDate`, `addDays`, `mondayOf`, `monthEnd`, `prevMonth`.
- **`packages/chat-protocol`**, **`worker/`** (the /ask Worker) and
  **`data/`** (the data Worker): below.
- **`tools/`** — repo tooling: `data` (the nightly's pull), `media`, `fonts`,
  `art`, `smoke`, and `lint` (lint rules run as unit tests).
- **Outside repos**, installed from GitHub Release tarballs pinned by URL in
  `package.json` (no npm publish): the halftone elements `@tristimb/dotted-grid`
  and `@tristimb/video-carousel` from
  [tatimblin/dotgrid](https://github.com/tatimblin/dotgrid), and the VS Code
  embed `@tristimb/fleet-demo` from
  [tatimblin/vscode-fleet](https://github.com/tatimblin/vscode-fleet). To
  change one, release there, bump the URL here and `bun install`.
- Share through the packages, not each other's `src`: site → theme,
  chat-protocol, domain; worker → chat-protocol, domain; data and tools →
  domain. Data files (`src/data/*.json`, `.csv`) are the contract between
  them. One test crosses: `data/src/index.test.ts` reads the nightly's
  `PULLS` (`tools/data/lib.ts`) to check every snapshot is pulled.

## Commands

- `bun run dev` — copies the fleet demo and cuts out the chat's paintings
  (`bun run art`), then `bunx astro dev` under Node. Do **not** use
  `bunx --bun astro dev`: it crashes the HMR WebSocket.
- `bun run build` — the same two steps, the chat's posts index, then the build.
- `bun run test:unit` — the unit tests (`*.test.ts`) beside the code in `src`,
  `theme`, `packages`, `tools`, `worker` and `data`. A bare `bun test` sees
  `src/` only (`bunfig.toml` says why).
- `bun run check` (astro check); `bun run typecheck` (Workers and packages).
- `bun run test` — Playwright (`tests/*.spec.ts`) against the BUILT site via
  `astro preview`, plus the stub /ask Worker. It builds first unless
  `PW_PREBUILT=1`. Ports: `PW_PORT` (default 4460; never 4321, the dev
  server's, or the suite quietly tests it) and `PW_STUB_PORT` (default 8797);
  set both when another suite may be running.
- `bun run chat:opening` — rewrites `src/data/chat-opening.json` from the
  Worker's registry (a Worker test fails while it's behind).
- `bun run media:push` — uploads new videos (see Media).

## Tests

- Specs import `test` from `tests/fixtures/test.ts`, not `@playwright/test`:
  it answers the media host from two tiny local clips
  (`tests/fixtures/media-stub.*`, the only videos in git), TMDB's and
  Spotify's image CDNs with `poster-stub.jpg`, and 404s `https://tatimblin.github.io/**` (embeds;
  `serveEmbed()` in `tests/fixtures/embed-route.ts` routes one to a stub).
- `tests/chat.spec.ts` (and `chat-shared`, `chat-unasked`) run the page
  against the stub Worker (`worker/evals/stub.ts`, the AI off).
  `tests/chat-bundle.spec.ts` holds the chat's scripts to a gzip budget.
- Many specs cover the frozen `/2026` page (the opener, its cards); keep them
  passing, but they guard nothing live.
- CI (`.github/workflows/deploy.yml`): a change to only content, data or docs
  skips the suite (build, smoke, deploy only). CI's Bun version is pinned in
  `.bun-version`.

## The chat (/) — the /ask Worker

The home page is a terminal that asks the **/ask Worker** (`worker/`,
`tristantimblin-ask`) and draws the NDJSON events it streams back; the page
runs no capability itself. It finds the Worker through `PUBLIC_ASK_URL` (a
repository variable, read at build).
- **`@whois/chat-protocol`** (`packages/chat-protocol`) is the contract both
  sides import: event schemas (`checkEvent`), the blocks reducer, sanitizing,
  the transcript, the card kinds (`cards/`). The page never imports from
  `worker/src`. Its schemas are `zod/mini` (`z.optional(x)`,
  `.check(z.minLength(1))`); the Worker checks with zod, and the page's
  build runs the same schemas on zod-lite (`src/zod-lite.ts`, held to zod
  by `zod-lite.test.ts`), so the page bundles no zod. A schema that needs a
  zod/mini function zod-lite lacks fails the page's build: add it there,
  and a case to `zod-lite.parity.ts`. The Worker's own tool inputs stay on
  full zod (`.describe()` for the model).
- **Capabilities** (one file each in `worker/src/capabilities/`) are the
  tools; their data comes from the data Worker over RPC
  (`worker/src/sources/<s>.ts`), the Spotify feed, or the posts index.
- **Adding things:** a capability and its source — `worker/README.md` "Adding
  a source"; a card kind — the comment at the top of
  `packages/chat-protocol/src/cards/define.ts`. The page draws only card@1
  (a frame of parts), theme@2 and topics@1 (`DRAWN` in `src/chat/cards`);
  any other kind shows its `text`. The Worker sends a kept old kind
  (a session's, a moment's) upgraded to card@1.
- **Evals** (`worker/evals/`, a golden set graded by code) run against a real
  Worker with the model on, or for free on the stub brain. CI runs them
  (`chat-evals.yml`) only when the variable `CHAT_EVALS` is `true` (off for
  now); that job needs the `CLOUDFLARE_API_TOKEN` secret.
- **Deploys:** the `deploy-worker` job in `deploy.yml`, on every master push
  that deploys the site (variable `ASK_WORKER_DEPLOY`). Never by hand from an
  agent. Details: `worker/README.md`.

## The data Worker — D1

`data/` (`tristantimblin-data`) is the only thing bound to the D1 database.
Each source (bike, hevy, github, amc, music, pageviews, volo) is a folder in
`data/src/`, listed once in `data/src/sources.ts`, run on Pacific time by one
5-minute cron (`data/wrangler.jsonc`); each run collects into D1 and rebuilds
the source's snapshot. Its tools answer the /ask Worker over a service
binding and `GET /v1/<source>/<tool>`. The nightly
(`.github/workflows/nightly.yml`, 14:00 UTC) pulls the snapshots into
`src/data` with `tools/data/pull.ts` (each file checked by its `PULLS` entry
in `tools/data/lib.ts`), commits and deploys the site.
- **Adding a source or a tool:** `data/README.md` "Adding a data source".
- **Rotating tokens** (bike, amc, volo) live in the `TOKENS` KV namespace:
  `data/README.md` "Rotating tokens".
- **Deploys:** the `deploy-data` job in `deploy.yml` (remote migrations, then
  deploy) when the variable `DATA_WORKER_DEPLOY` is `true`. Never by hand from
  an agent.

## Page views — GoatCounter

`src/lib/analytics/count.ts` counts each `astro:page-load` on the production
host only (never localhost, a preview or `navigator.webdriver`), under the
page's `<meta name="hit-path">` (Layout's `hitPath`). The data Worker reads
GoatCounter into D1, the nightly pulls `src/data/pageviews.json`, and `/txt`
shows counts of 10 and up (`src/lib/pageviews.ts`). `tests/hit.spec.ts`.

## Media — videos live in R2, not git

Never commit video files or add them to `public/`. They are in the R2 bucket
`tristantimblin-dev-media` (`https://media.tristantimblin.dev`); pages call
`media(name)` (`src/lib/media.ts`), which `src/data/media.json` maps to a
hash-named key. To add one: render into `media/` (gitignored), `bun run
media:push`, commit `media.json`. Details: `tools/media/README.md`.

## Embeds and demos

A live experiment from another repo is `<Embed>` (`src/components/Embed.astro`)
in a post, or a full-screen demo at `/demo/<slug>/`; `src/data/embeds.json`
pins each one's host and version. How embeds are hosted, and how to host a
new demo: the header of `src/lib/embeds.ts`. `PUBLIC_EMBED_BASE` points a
build's R2 embeds at a local stand-in. The fleet demo is copied into
`public/fleet-demo/` (gitignored) by `copy:fleet-demo`, which `dev` and
`build` run first.

**/2026's cursive card:** the production agent refuses every origin but this
site's, so try a local build against staging:
`PUBLIC_CURSIVE_AGENT=https://staging.agent.cursive.info bun run build`.

## Design system — read before writing UI CSS

Prefer **`@whois/design-system`** (`theme/design-system`) components and
tokens over bespoke CSS. **The gate** (stop at the first match):

1. Maps to a DS component (text, heading, layout, button, card, pill, chip,
   link, list, icon, figure, hit area)? → use it.
2. Bespoke layout with no component? → your own CSS, but consume DS tokens.
   Never hardcode a value a token exists for.
3. Genuinely unique visual (art direction)? → hand-roll it, still on tokens.
4. Same pattern in ≥2 places? → expand the package, don't copy-paste.

Rules that bite: one theme, three registered colours (`--theme-paper`,
`--theme-ink`, `--theme-accent`), every other colour derived; never key styles
off a class, attribute or `prefers-color-scheme`. Edges are `var(--border)`
(1px dashed), never `1px solid` or a hex colour. Animate only what the
compositor can (`tools/lint/composited.test.ts` enforces it). Halftone tuning
goes in `src/styles/halftone.css`, not markup attributes (an attribute beats
the preset).

**Full guide:** [`theme/design-system/CONVENTIONS.md`](theme/design-system/CONVENTIONS.md)
(the gate, themes, token files, fonts). **Live catalogue:** `/design-system`
on the dev server, every component in every variant.
