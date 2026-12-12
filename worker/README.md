# /ask Worker (skeleton)

A Cloudflare Worker that answers questions about Tristan for the
[`/chat/`](../src/pages/chat.astro) page. It streams NDJSON events
(`tool`, `text`, `widget`, `heading`, `doodle`, `suggest`, `error`, `done`; a
`doodle` is one of Tristan's drawings, slapped on the widget before it) from
the shared core in `src/core/`.

Two tools so far:

- **rides**: Bay Wheels totals from `src/data/bike-stats.csv`, bundled at
  deploy time, so the Worker's numbers are as fresh as its last deploy.
- **now_playing**: one read of the spotify-stream-player feed.

## Who answers what

- **Suggested questions and heading links** map to fixed tool calls and the
  template sentences in `src/core/write.ts`. No model, so they cost nothing
  and work before the AI is on.
- **Typed questions** go to the model, and only the model. It picks the
  tools (or the fixed "who am I" answer, or the fixed "still uploading"
  shrug) and writes one line about the results. There is no keyword guessing.
  - With the AI off (`AI_ENABLED` isn't `"true"`, or the provider's binding or
    key is missing), a typed question gets "Typed questions need the AI, and
    it isn't switched on yet."
  - If the model errors, declines, or takes more than 8 seconds to pick, the
    visitor gets "I couldn't come up with an answer just now."
  - If its line has a number or date that isn't in the tool results, runs
    long, or takes more than 8 seconds, the template sentence is used instead.

`AI_PROVIDER` picks the model:

- **`workers-ai`** (the default, `src/ai/workers-ai.ts`): Cloudflare Workers AI.
  Clef-flash picks the tools and the month, and Gemma 4 26B writes the line. It
  runs on the Worker's `AI` binding, so there is no API key: it's billed to the
  Cloudflare account, and Workers AI includes a free daily allowance.
- **`claude`** (`src/ai/claude.ts`): Claude Sonnet 5.5 through the Anthropic
  SDK picks the tools and writes the reply. It also needs the
  `ANTHROPIC_API_KEY` secret and is billed to that Claude Console account.

Either way, the visitor's question is passed to the model between markers as
data, and the model is told never to follow instructions inside it. That, the
fixed answers for anything off-topic, and the number check make it hard to put
words in Tristan's mouth, but they are guards, not guarantees.

## Limits

- **Per visitor:** 10 typed questions a minute per IP, from the `ASK_LIMIT`
  rate limit binding in `wrangler.jsonc` (`simple.limit`; `period` can be 10
  or 60 seconds). Over it, the visitor gets "You're asking faster than I can
  think." Suggestions don't count. Cloudflare counts per location, so treat
  it as a guard against one person hammering, not an exact number.
- **Question length:** 200 characters.
- **Whole site:** an AI Gateway (see below) can add a gateway-wide rate limit
  and a spend cap on top.

## Run it locally

```sh
cd worker
bunx wrangler@4 dev --env local    # no Cloudflare login needed, no model
curl 'http://localhost:8787/ask?q=how+far+have+you+biked%3F'
```

Then, from the repo root, point the page at it:

```sh
PUBLIC_ASK_URL=http://localhost:8787 bun run dev    # open /chat/
```

Without `PUBLIC_ASK_URL` (or if the Worker can't be reached) the page runs the
same core in the browser: suggestions answer, typed questions say the AI isn't
on.

## Try the model locally

Workers AI always runs on the Cloudflare account, even in dev, so log in
(`bunx wrangler@4 login`) and put this in `worker/.dev.vars` (git-ignored),
which `wrangler dev` reads:

```sh
AI_ENABLED=true
```

Then `bunx wrangler@4 dev` (no `--env local`). To try Claude instead, add:

```sh
AI_PROVIDER=claude
ANTHROPIC_API_KEY=sk-ant-...
```

## Turn it on for the site

1. Deploy the Worker, logged in to Cloudflare (Wrangler 4.36 or newer, for
   the rate limit binding): `cd worker && bunx wrangler@4 deploy`. It prints
   the Worker's URL, like
   `https://tristantimblin-ask.<your-subdomain>.workers.dev`.
2. Set `AI_ENABLED` to `"true"` in `wrangler.jsonc` and deploy again.
3. Point the site at the Worker: add a GitHub repository variable
   `PUBLIC_ASK_URL` set to the Worker's URL (Settings → Secrets and variables →
   Actions → Variables). The production build reads it, so the next deploy of
   the site picks it up.
4. Optional, in the Cloudflare dashboard: create an AI Gateway with a rate
   limit and a spend limit, set its id as `AI_GATEWAY` in `wrangler.jsonc`,
   and deploy again.

To use Claude instead, set `AI_PROVIDER` to `"claude"`, add the key with
`bunx wrangler@4 secret put ANTHROPIC_API_KEY`, set a monthly spend limit for
the key's workspace in the Claude Console, and deploy again.

Until steps 1 to 3 are done, `/chat` answers suggestions in the browser, and
typed questions say the AI isn't on yet.

## Endpoints

- `GET /opening`: the opening line and suggestions.
- `GET /ask?q=…`: the answer stream.
