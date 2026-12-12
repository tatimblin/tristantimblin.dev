# /ask Worker (skeleton)

A Cloudflare Worker that answers questions about Tristan for the
[`/chat/`](../src/pages/chat.astro) page. It streams NDJSON events
(`tool`, `text`, `widget`, `heading`, `doodle`, `link`, `suggest`, `error`,
`done`; a `doodle` is one of Tristan's drawings, slapped on the widget before it) from the shared core in `src/core/`.

Two tools so far:

- **rides**: Bay Wheels totals from `src/data/bike-stats.csv`, bundled at
  deploy time, so the Worker's numbers are as fresh as its last deploy.
- **now_playing**: one read of the spotify-stream-player feed.

Routing is keyword matching. The Workers AI path (Clef-flash router, Gemma 4
writer, in `src/ai/`) only runs when `AI_ENABLED` is `"true"` and the `AI`
binding is present. Anything the model writes is checked so that every number
in it comes from the tools; otherwise the plain template answer is used.

## Run it locally

```sh
cd worker
bunx wrangler@4 dev --env local    # no AI binding, no Cloudflare login needed
curl 'http://localhost:8787/ask?q=how+far+have+you+biked'
```

Then, from the repo root, point the page at it:

```sh
PUBLIC_ASK_URL=http://localhost:8787 bun run dev    # open /chat/
```

Without `PUBLIC_ASK_URL` (or if the Worker doesn't answer) the page runs the
same core in the browser, so `bun run dev` alone works too.

## Try the AI path

Set `AI_ENABLED` to `"true"` in `wrangler.jsonc` and run `bunx wrangler@4 dev`
(no `--env local`) while logged in to Cloudflare. Workers AI calls always run
remotely and are billed to the account. `AI_GATEWAY` can name an AI Gateway.

## Endpoints

- `GET /opening`: the opening line and suggestions.
- `GET /ask?q=…` or `POST /ask` with `{"q": "…"}`: the answer stream.
