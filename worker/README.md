# /ask Worker (skeleton)

A Cloudflare Worker that answers questions about Tristan for the
[`/chat/`](../src/pages/chat.astro) page. It streams NDJSON events
(`tool`, `text`, `widget`, `heading`, `doodle`, `link`, `suggest`, `error`,
`done`; a `doodle` is one of Tristan's drawings, slapped on the widget before it) from the shared core in `src/core/`.

Two tools so far:

- **rides**: Bay Wheels totals from `src/data/bike-stats.csv`, bundled at
  deploy time, so the Worker's numbers are as fresh as its last deploy.
- **now_playing**: one read of the spotify-stream-player feed.

Routing is keyword matching unless the model is on. The model path
(`src/ai/claude.ts`) uses Claude Sonnet 5.5 through the Anthropic SDK: one
model picks the tools and writes the reply. It only runs when `AI_ENABLED` is
`"true"` and the `ANTHROPIC_API_KEY` secret is set. Anything the model writes
is checked so that every number in it comes from the tools; otherwise the plain
template answer is used. If the model errors, declines or runs long, the
question goes to keyword routing instead. The suggested questions never reach
the model, so clicking them costs nothing.

A typed question makes two requests (one to pick the tools, one to write), at
Sonnet 5.5's $2 per million input tokens and $10 per million output: a little
under a cent each. The SDK (`@anthropic-ai/sdk`) is a dependency of the repo
root, so `bun install` there covers the Worker too.

## Run it locally

```sh
cd worker
bunx wrangler@4 dev                # no Cloudflare login needed
curl 'http://localhost:8787/ask?q=how+far+have+you+biked'
```

Then, from the repo root, point the page at it:

```sh
PUBLIC_ASK_URL=http://localhost:8787 bun run dev    # open /chat/
```

Without `PUBLIC_ASK_URL` (or if the Worker doesn't answer) the page runs the
same core in the browser, so `bun run dev` alone works too.

## Try the model locally

Put the key in `worker/.dev.vars` (git-ignored), which `wrangler dev` reads:

```sh
ANTHROPIC_API_KEY=sk-ant-...
AI_ENABLED=true
```

Get a key from the Claude Console (platform.claude.com). Each typed question
is billed to that Console account.

## Turn it on for the site

1. Deploy the Worker, logged in to Cloudflare:
   `cd worker && bunx wrangler@4 deploy`. It prints the Worker's URL, like
   `https://tristantimblin-ask.<your-subdomain>.workers.dev`.
2. Add the key as a secret: `bunx wrangler@4 secret put ANTHROPIC_API_KEY`.
3. Set `AI_ENABLED` to `"true"` in `wrangler.jsonc` and deploy again.
4. Point the site at the Worker: add a GitHub repository variable
   `PUBLIC_ASK_URL` set to the Worker's URL (Settings → Secrets and variables →
   Actions → Variables). The production build reads it, so the next deploy of
   the site picks it up.
5. Set a monthly spend limit for the key's workspace in the Claude Console,
   since anyone on the site can type a question.

Until step 4, `/chat` answers in the browser with keyword routing, as it does
today. Steps 1 and 4 alone (no key) move answers to the Worker with no model.

## Endpoints

- `GET /opening`: the opening line and suggestions.
- `GET /ask?q=…` or `POST /ask` with `{"q": "…"}`: the answer stream.
