# /ask Worker (skeleton)

A Cloudflare Worker that answers questions about Tristan for the
[`/chat/`](../src/pages/chat.astro) page. It streams NDJSON events
(`tool`, `text`, `widget`, `heading`, `doodle`, `link`, `suggest`, `error`,
`done`; a `doodle` is one of Tristan's drawings, slapped on the widget before it) from the shared core in `src/core/`.

Two tools so far:

- **rides**: Bay Wheels totals from `src/data/bike-stats.csv`, bundled at
  deploy time, so the Worker's numbers are as fresh as its last deploy.
- **now_playing**: one read of the spotify-stream-player feed.

Routing is keyword matching unless the model is on (`AI_ENABLED` is
`"true"`). `AI_PROVIDER` picks which model answers:

- **`workers-ai`** (the default, `src/ai/workers-ai.ts`): Cloudflare Workers AI.
  Clef-flash picks the tools and the month, and Gemma 4 26B writes the line. It
  runs on the Worker's `AI` binding, so there is no API key: it's billed to the
  Cloudflare account, and Workers AI includes a free daily allowance. The build
  plan estimated a few hundredths of a cent per typed question.
- **`claude`** (`src/ai/claude.ts`): Claude Sonnet 5.5 through the Anthropic
  SDK picks the tools and writes the reply. It also needs the
  `ANTHROPIC_API_KEY` secret and is billed to that Claude Console account:
  two requests per typed question, at $2 per million input tokens and $10 per
  million output, a little under a cent each. It's better at voice and odd
  phrasing; Workers AI is enough for picking a tool and saying a number.

Either way, anything the model writes is checked so that every number in it
comes from the tools; otherwise the plain template answer is used. If the
model errors, declines, isn't sure or runs long, the question goes to keyword
routing instead. If the provider's binding or key is missing, the Worker
answers by keywords too. The suggested questions never reach the model, so
clicking them costs nothing. The SDK (`@anthropic-ai/sdk`) is a dependency of
the repo root, so `bun install` there covers the Worker too.

## Run it locally

```sh
cd worker
bunx wrangler@4 dev --env local    # no Cloudflare login needed, no model
curl 'http://localhost:8787/ask?q=how+far+have+you+biked'
```

Then, from the repo root, point the page at it:

```sh
PUBLIC_ASK_URL=http://localhost:8787 bun run dev    # open /chat/
```

Without `PUBLIC_ASK_URL` (or if the Worker doesn't answer) the page runs the
same core in the browser, so `bun run dev` alone works too.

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

Get a key from the Claude Console (platform.claude.com). Each typed question
is billed to that Console account.

## Turn it on for the site

1. Deploy the Worker, logged in to Cloudflare:
   `cd worker && bunx wrangler@4 deploy`. It prints the Worker's URL, like
   `https://tristantimblin-ask.<your-subdomain>.workers.dev`.
2. Set `AI_ENABLED` to `"true"` in `wrangler.jsonc` and deploy again.
3. Point the site at the Worker: add a GitHub repository variable
   `PUBLIC_ASK_URL` set to the Worker's URL (Settings → Secrets and variables →
   Actions → Variables). The production build reads it, so the next deploy of
   the site picks it up.
4. Since anyone on the site can type a question, put a cap in front of it:
   create an AI Gateway with a rate limit, set its id as `AI_GATEWAY` in
   `wrangler.jsonc`, and deploy again.

To use Claude instead, set `AI_PROVIDER` to `"claude"`, add the key with
`bunx wrangler@4 secret put ANTHROPIC_API_KEY`, set a monthly spend limit for
the key's workspace in the Claude Console, and deploy again. Switching back is
the one setting.

Until step 3, `/chat` answers in the browser with keyword routing, as it does
today. Steps 1 and 3 alone (model off) move answers to the Worker with no model.

## Endpoints

- `GET /opening`: the opening line and suggestions.
- `GET /ask?q=…` or `POST /ask` with `{"q": "…"}`: the answer stream.
