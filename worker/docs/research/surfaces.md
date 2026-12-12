# C. Surfaces: web + SSH (+ MCP/API) over one core

Research date 2026-12-12. Sources inline. Items marked (unverified) rest on one secondary source or a search snippet.

## TL;DR

- **Do the web multi-turn upgrade now, on the existing Worker.** Move from "one question in, NDJSON out" to a turn request carrying a `sessionId` plus the client's short history, keep NDJSON (or switch to SSE framing) over fetch, and make the event vocabulary a versioned, surface-neutral protocol modelled on the AI SDK UI message stream (text-start/delta/end, tool-input-*, tool-output-available, `data-*` parts). A Durable Object per session (Agents SDK `AIChatAgent` or a hand-rolled DO with `agents/streams`) is the step after that, for when resume-after-reload matters.
- **SSH in TypeScript, as a thin client of the Worker over HTTP.** A small Node/Bun process using `ssh2`, with a hand-rolled ANSI line renderer (not a full Ink TUI at first), consumes the same event stream as the browser and renders each `data-*` widget as text. Go/Charm (Wish + Bubble Tea + Lip Gloss) is the better-polished TUI toolkit and is what terminal.shop uses, but it forks the renderer layer into a second language. Since the SSH front end only talks HTTP to the Worker, either language works; TS keeps the widget-to-text renderers next to the web ones.
- **Hosting SSH: a $5-6/mo VPS (Hetzner CX23 / similar) or Fly.io machine + dedicated IPv4 (~$2/mo + machine), on a grey-cloud subdomain `ssh.tristantimblin.dev`**, is the cheapest low-ops path. `ssh tristantimblin.dev` on the apex needs Cloudflare Spectrum (Pro zone plan + paid add-on), because the apex is orange-clouded to Pages/Workers and Cloudflare's anycast IPs do not take port 22. New in 2026: Workers can accept inbound TCP via a Spectrum Worker-origin app (public beta 2026-11-19), so the all-Cloudflare path exists, but it requires Pro + Spectrum and is beta.
- **MCP server later, cheap:** the same core behind `createMcpHandler` on the Worker, one `ask_tristan` tool that returns text (and optionally an MCP Apps `ui://` widget). That is the "capability negotiation" story already standardised.
- **Don't adopt AG-UI wholesale.** Borrow the AI SDK v5+ part shapes for the wire (so `useChat`-style clients and AI SDK tooling could consume it), keep your own small TS types; AG-UI is worth it only if you want CopilotKit-style third-party frontends.

---

## 1. SSH app prior art

### terminal.shop
- Coffee sold over `ssh terminal.shop`; built by the terminal team (ThePrimeagen/TJ DeVries involvement, parts built live on stream). Charm's write-up: https://charm.sh/blog/terminaldotshop
- Stack per secondary analysis: Go + Charm **Wish** (SSH server) + **Bubble Tea** (Elm-style TUI) + **Lip Gloss** (styling); the visitor's SSH public key is the account, no signup. https://flaviocopes.com/ssh-apps/
- Repo (mirror/fork viewed: https://github.com/fwang/terminal): a monorepo with `infra/`, `packages/`, `sst.config.ts`, Bun, a Stainless-generated API SDK (`stainless.yml`), Go for the terminal client, deploying via **SST to AWS** (`us-east-2`) with Cloudflare for DNS/Workers/KV/R2. Takeaway: the SSH TUI is a *client of their own HTTP API* (generated SDK), not a separate backend. That is exactly the "SSH front end calls the Worker over HTTP" pattern recommended here. (Exact SSH hosting, e.g. ECS + NLB, was not visible in the README.)

### Charm toolkit (Go)
- **Wish**: SSH server library with middleware; the bubbletea middleware gives each SSH session its own `tea.Program` wired to the session PTY. https://github.com/charmbracelet/wish
- Middleware available out of the box: rate limiter (per-IP token bucket, e.g. 1 conn/s burst 5 over 1000 IPs), logging, active-terminal check, idle timeout and max timeout (`WithIdleTimeout`, `WithMaxTimeout`), host key auto-generation (`WithHostKeyPath`, ed25519). https://flaviocopes.com/ssh-apps/
- Bubble Tea v2 moved import paths to `charm.land/...`; many examples online are v1.
- Glamour (markdown → ANSI) is the natural renderer for model text; Lip Gloss for boxes/tables mimicking widgets.

### TypeScript/Node
- **ssh2** (mscdex) — pure-JS SSH2 server+client, Node ≥16, mature: `new ssh2.Server({ hostKeys: [...] }, client => ...)`, handle `authentication` (accept `none`/any publickey for anonymous), `session` → `pty` (cols/rows), `window-change`, `shell` → a duplex stream. https://github.com/mscdex/ssh2
- **Ink** (React for CLIs): `render(<App/>, { stdout, stdin, stderr })` accepts custom streams (https://app.unpkg.com/ink@7.1.1/files/build/render.d.ts), so an ssh2 channel can be adapted by giving it `columns`/`rows`, `isTTY`, emitting `resize` on window-change, and putting stdin in raw mode. No canonical ssh2+Ink example was found; it's a known-doable but DIY adapter (the Node alternative noted at flaviocopes.com/ssh-apps).
- Lightweight alternative to Ink: write ANSI directly (chalk/picocolors + a markdown-to-ANSI lib such as `marked-terminal`) as a streaming line renderer. A chat transcript is append-only, so a full-screen TUI is optional; this is far less code and plays nicely with `ssh host "question"` (non-PTY exec mode).

### Go (Charm) vs TypeScript

| | Go + Wish/Bubble Tea | TS + ssh2 (+ Ink or plain ANSI) |
|---|---|---|
| SSH server maturity | Excellent; built for exactly this, batteries-included middleware | ssh2 solid but lower-level; you write auth/rate-limit/timeouts |
| TUI polish | Best-in-class (Lip Gloss, Glamour, Bubbles components) | Ink is good; ANSI-by-hand is simplest |
| Share code with core | Only via HTTP/event schema (duplicate types or generate from JSON Schema) | Can import the event types and the widget→text renderers directly |
| Deploy | One static binary, tiny RAM | Node/Bun process, ~50-100 MB RAM |
| Second language to maintain | Yes | No |

Verdict: because the recommended architecture has the SSH server call the Worker over HTTP anyway, the "sharing" benefit of TS is mostly about **types and text renderers**, which is real but modest. Pick TS if you want one language and the text renditions to live beside the DOM widgets; pick Go/Charm if the SSH surface is meant to be a showpiece TUI. A middle path: TS core emits a `text` fallback for every widget event, so a Go client would never need per-widget logic.

### Portfolio-over-SSH prior art
SSH portfolio projects are common (e.g. https://dev.to/agnelnieves/building-a-terminal-portfolio-you-can-ssh-into-3h9b, https://hackernoon.com/how-i-turned-my-website-into-an-ssh-terminal-app), almost all Wish + Bubble Tea on a VPS or Fly.

---

## 2. Hosting SSH in a Cloudflare-centric stack

Key constraint: SSH has no Host header, so the hostname you `ssh` to must resolve to an IP that accepts TCP/22 for *your* app. An orange-clouded apex resolves to Cloudflare anycast, which only proxies HTTP(S) ports unless Spectrum is in front.

| Option | Works for anonymous `ssh host`? | Cost | Ops | Notes |
|---|---|---|---|---|
| **Cloudflare Tunnel** to VM/homelab | **No** for public visitors | Free | Low | Non-HTTP public hostnames require `cloudflared access ssh/tcp` on the *client* (https://developers.cloudflare.com/tunnel/routing). Only useful as Spectrum's origin (below) or for private access. |
| **Cloudflare Containers** alone | **No** | Workers Paid $5 + usage | Low | No public TCP; container SSH is only via `wrangler containers ssh` for the owner (https://developers.cloudflare.com/containers/ssh/, changelog 2026-05-12). Requests come through a Worker. |
| **Spectrum (SSH app) → origin IP** | Yes, on apex or subdomain | Pro zone ($20-25/mo) + Spectrum add-on; Pro reportedly 5 GB incl., $1/GB, **max 10 concurrent connections** (unverified, billing mirror) | Medium | Spectrum origin can be a Tunnel virtual network (single private IP, no proxy protocol) or a load balancer (https://developers.cloudflare.com/spectrum/get-started/). So Spectrum → Tunnel → homelab is possible. 10 concurrent conns is a real cap. |
| **Spectrum Worker-origin → Worker `connect()` → DO → Container** | Yes | Pro/Business + Spectrum add-on + Workers Paid; one lite container ≈ $9.50/mo worst case incl. $5 base (unverified) | Medium, beta | Workers inbound TCP announced 2026-08-03 (https://blog.cloudflare.com/grpc-workers/), reported public beta 2026-11-19; Pro/Business get **one** Worker-origin app on one TCP port, no edge TLS, runtime updates drop long-lived connections (https://ecorpit.com/cloudflare-workers-inbound-tcp-grpc-spectrum-pro-business-2026/, secondary). You could even run an SSH server in the Worker itself if a Workers-compatible SSH implementation existed (ssh2 depends on Node `net`/`crypto`; under `nodejs_compat` this is unproven), or forward to a Container running Wish/ssh2. Elegant, but beta + plan upgrade + connections cut on deploys. |
| **Fly.io** machine + dedicated IPv4 | Yes | ~$2/mo IPv4 + shared-cpu-1x (~$2-4/mo) | Low-medium | Shared IPv4 only does 80/443; raw TCP needs `fly ips allocate-v4` (https://fly.io/docs/networking/services/, https://community.fly.io/t/is-it-possible-to-deploy-a-ssh-server-and-log-in-with-the-container/16421). Put host key on a volume or secret or every deploy changes it. |
| **Cheap VPS** (Hetzner CX23 ≈ €5.5-6/mo incl. IPv4 after 2026 price rises) | Yes | ~$6/mo | Medium (patching) | Move admin sshd to another port (or Tailscale-only), bind the app to 22 with `CAP_NET_BIND_SERVICE` under systemd (https://flaviocopes.com/ssh-apps/). Hetzner price context: https://docs.hetzner.com/general/infrastructure-and-availability/price-adjustment/ |
| **Homelab** (existing Ubuntu box + Tailscale) | Only with port-forward + public IP, or via Spectrum→Tunnel | $0 | Medium; exposes home IP if port-forwarded | Not recommended to port-forward 22 from home. |

### Apex vs subdomain
- `ssh tristantimblin.dev` requires the apex A record to accept 22. With the site orange-clouded, only Spectrum makes that work. Spectrum apps on the apex alongside an existing proxied HTTP record: docs say leave subdomain blank for apex, but don't reuse a Load Balancing hostname; co-existence with a Pages/Workers custom domain on the same name is not explicitly documented — test before committing.
- Without Spectrum: use `ssh ssh.tristantimblin.dev` (or `chat.`/`ask.`) as a **DNS-only (grey-cloud)** A/AAAA record to the VPS/Fly IP. That's what most SSH portfolio sites do. It exposes the box's IP; fine for a single-purpose host.

### How the SSH server calls the core
- **Recommended: HTTP to the Worker** (`GET/POST /ask` with an `X-Surface: ssh` / capability header and a server-to-server token). Pros: one deployment of the agent loop, secrets (Anthropic key, Spotify/Strava tokens) stay in Cloudflare, rate limits and per-visitor budget enforced in one place, SSH box is stateless and replaceable. Cons: an extra hop (negligible against LLM latency).
- Import-as-library: only sensible if the SSH server is a TS process *and* you're willing to duplicate secrets and data-source credentials onto the VPS. The core depends on Workers bindings (KV/DO/env), so it would need an adapter layer. Not worth it.
- Pass the visitor's identity (SSH key fingerprint hash, client IP) to the Worker so its per-visitor limit applies to SSH users too; authenticate the SSH box to the Worker with a shared secret or a Cloudflare Access service token.

### Abuse controls for anonymous SSH
- Accept `none`/any public key auth; use the key fingerprint as a stable visitor id (terminal.shop-style) and IP as fallback.
- Per-IP connection rate limit (Wish ratelimiter or a token bucket in ssh2), max concurrent sessions per IP, global session cap, idle timeout (~5-10 min), hard max session (~30-60 min), max input length, and **the Worker's existing per-visitor LLM budget** as the real cost control.
- Expect constant bot traffic on 22 (credential stuffing); make failed/odd auth cheap, never spawn work before a PTY/shell request, and log sparingly.
- Host key: generate ed25519 once, store outside the image (volume/secret), back it up; rotating it triggers `REMOTE HOST IDENTIFICATION HAS CHANGED` for returning users. Publish the fingerprint on the website (and optionally SSHFP DNS records).
- Support both `ssh host` (interactive PTY) and `ssh host "what are you listening to?"` (exec, no PTY: plain text out, no ANSI cursor tricks) — cheap win.

---

## 3. Web transport for multi-turn chat

| Transport | Fit | Notes |
|---|---|---|
| **NDJSON over fetch (current)** | Good | Works with POST bodies, AbortController cancellation, backpressure via ReadableStream. No built-in resume. GET limits payload size, so move to POST once history is sent. |
| **SSE (`text/event-stream`)** | Good | Same as above plus standard framing, `id:`/`Last-Event-ID` for resume, keep-alive comments; AI SDK UI stream uses SSE JSON parts with `data: [DONE]`. `EventSource` is GET-only, but fetch + SSE parser works with POST. |
| **WebSocket** | Overkill for request/response turns | Useful only for server-initiated pushes (e.g. live now-playing ticks) or true bidirectional steering; Durable Object hibernation makes it cheap on Cloudflare. |
| **Cloudflare Agents SDK (`AIChatAgent`, DO per session)** | Best for persistence + resume | Messages persisted in DO SQLite; **resumable streaming** built in: stream chunks stored in SQLite, reconnecting client resumes where it left off (since agents v0.2.24, 2025-11-26; https://developers.cloudflare.com/changelog/2025-11-26-agents-resumable-streaming/, https://developers.cloudflare.com/agents/communication-channels/chat/chat-agents/). Client abort is local by default; explicit `stop()` cancels the server turn. Lower-level `agents/streams` gives a replayable chunk log per stream (https://developers.cloudflare.com/agents/runtime/capabilities/streams/). Uses WebSocket by default; speaks the AI SDK UI message format. |

Session state options, in increasing weight:
1. **Client-held history** (send last N turns with each request, signed/truncated server-side). Zero server state; fine for a personal site; SSH server can hold it in memory per session.
2. **KV/D1 keyed by sessionId** — durable transcripts, no resume of in-flight streams.
3. **DO per session** — authoritative history, in-flight resume, per-session serialization (no double-submits), cancellation that actually stops the model call, natural place for per-visitor limits.

Cancellation: wire `request.signal` (fetch abort) through to the Anthropic SDK call so a closed tab or Ctrl-C over SSH stops token spend. In a DO model, cancel is an explicit message.
Backpressure: ReadableStream `pull`-based streaming in Workers handles it; for SSH, write to the channel and respect `write()` return/`drain`.

### Protocol choice: AI SDK UI message stream vs AG-UI
- **AI SDK UI message stream** (https://ai-sdk.dev/docs/ai-sdk-ui/stream-protocol): SSE, header `x-vercel-ai-ui-message-stream: v1`, parts: `start`, `start-step`/`finish-step`, `text-start|delta|end` (id-linked), `reasoning-*`, `tool-input-start|delta|available`, `tool-output-available`, `tool-approval-request`, `source-url`, `file`, **`data-<name>` custom typed parts** (e.g. `{"type":"data-weather","data":{...}}`), `error`, `abort`, `finish` with `finishReason`, `[DONE]`. Cloudflare's `AIChatAgent` and `useAgentChat` use this message model, so aligning with it makes a later DO migration nearly free.
- **AG-UI** (https://docs.ag-ui.com/sdk/js/core/events): ~16 event types — `RUN_STARTED/FINISHED/ERROR`, `TEXT_MESSAGE_START/CONTENT/END`, `TOOL_CALL_START/ARGS/END/RESULT`, `STATE_SNAPSHOT/DELTA`, `MESSAGES_SNAPSHOT`, `CUSTOM`, `RAW`. Strength: framework-neutral, state sync, used by CopilotKit and others; TanStack AI implements it.
- **Is adoption worth it?** Interop value for a single-site chat is low; consumers are your own web page and your own SSH client. But the shapes are good and battle-tested, so **mirror AI SDK part names** (cheapest path to `useChat`/`AIChatAgent` compatibility) and treat widgets as `data-*` parts. Writing an AG-UI adapter later is a ~100-line event mapping if ever needed.

---

## 4. Surface-agnostic core design

```
                ┌──────────────── core (TS, runs in the Worker) ───────────────┐
 request ──────▶│ turn(input, history, caps, visitor) → AsyncIterable<Event>   │
 (surface,caps) │  agent loop · tools (rides, spotify, …) · limits · persona   │
                └──────────────────────────────────────────────────────────────┘
                     │ Event stream (versioned schema, JSON)
     ┌───────────────┼──────────────────┬──────────────────────┐
  web adapter     SSH adapter (Node)   MCP adapter            plain API
  SSE/NDJSON →    HTTP client →        createMcpHandler,      JSON/NDJSON
  DOM widgets     ANSI text renderer   tool returns text      for others
                                        (+ optional ui://)
```

Principles:
1. **Core emits semantic events, never markup.** A tool result becomes `{type:"data-ride", id, data:{distanceKm, elevationM, polyline, date}, text:"Rode 42 km / 610 m on Sat"}`. Every widget part carries a **`text` fallback** written by the tool (or a shared formatter). Renderers are per-surface: `widgets/ride/dom.ts`, `widgets/ride/ansi.ts`; any surface without a renderer prints `text`.
2. **Capability negotiation is a request field**, e.g. `caps: { widgets: ["ride","now-playing"], markdown: true, ansi: false, maxWidth: 80, images: false, links: "osc8" }` (SSH: `ansi:true, maxWidth: cols, links: osc8|plain`; MCP: `markdown:true, widgets:[]`). The core uses caps for (a) which widget parts to emit vs inline as text, and (b) a line in the system prompt ("the reader is in an 80-column terminal; no tables wider than that"). Same shape as MCP's extension negotiation where UI-capable tools still return text to clients that didn't negotiate `io.modelcontextprotocol/ui` (MCP Apps, official since 2026-01-26: https://blog.modelcontextprotocol.io/posts/2026-01-26-mcp-apps/, spec SEP-1865: https://modelcontextprotocol.io/seps/1865-mcp-apps-interactive-user-interfaces-for-mcp).
3. **Version the event schema** (`v: 1` on `start`, or a header like the AI SDK's) and keep it in one TS module exporting types + a zod/JSON Schema, so a Go client could generate types if you ever go Charm.
4. **Surface is an input to limits and logging, not a fork in logic**: `surface: "web"|"ssh"|"mcp"|"api"` rides along for analytics and per-surface budgets.
5. **Streaming discipline**: text deltas stream; widgets arrive whole (one `data-*` part when the tool finishes), optionally preceded by a `tool-input-available` "fetching rides…" status the SSH client can render as a spinner line.
6. **MCP surface**: on Cloudflare use the Agents SDK's stateless `createMcpHandler` (Streamable HTTP; McpAgent is the older DO-per-session API) https://developers.cloudflare.com/agents/model-context-protocol/protocol/transport/. Expose `ask_tristan(question)` returning the text rendition (and optionally a `ui://` resource reusing the web widget HTML for MCP Apps hosts). New MCP spec puts `Mcp-Method`/`Mcp-Name` in headers so edge rate-limit rules can key on them (https://blog.cloudflare.com/mcp-v2/). Rate-limit hard: other agents will loop.

---

## Recommendation and phased path

**Phase 0 — now (on the current Worker, ~days, $0 extra):**
- Define `events.ts`: AI SDK-shaped parts + `data-*` widget parts each with `text` fallback; version field. Keep NDJSON or switch the framing to SSE (cheap; gains `Last-Event-ID` later).
- Change `/ask` to POST `{ sessionId, messages (last N), caps, surface }`; client-held history. Thread `request.signal` to the model call for cancellation.
- Add `widgets/<name>/ansi.ts` beside the DOM renderers (pure functions, unit-tested) even before SSH exists; also a `?format=text` mode on the API so `curl tristantimblin.dev/ask?q=…` works — a near-free "terminal surface" that proves the abstraction.

**Phase 1 — SSH (~1 week, ~$5-8/mo, low-moderate ops):**
- TS `ssh2` server (Bun/Node) on a Hetzner CX23 or Fly machine + dedicated IPv4, at **`ssh.tristantimblin.dev` (grey-cloud)**. Line-mode REPL with streaming ANSI (no Ink initially); `exec` mode for one-shot questions. Calls the Worker over HTTPS with a service token, forwards key-fingerprint/IP for the per-visitor limit.
- Abuse: per-IP connect rate, concurrent caps, idle 10 min / max 60 min, input length cap; host key persisted + fingerprint published.
- Ops: unattended-upgrades, systemd unit with `CAP_NET_BIND_SERVICE`, admin SSH via Tailscale only. Or Fly to skip OS patching (volume for host key).
- Choose Go/Charm instead only if you want the full-screen showpiece; the protocol makes that swap a client-only rewrite.

**Phase 2 — sessions & resume (when multi-turn gets real use; Workers Paid $5/mo, likely already have):**
- DO per session (Agents SDK `AIChatAgent` — aligns with the AI SDK format chosen in Phase 0) for server-held history, resumable streams after reload, real stop(). SSH sessions map 1:1 to a DO session.

**Phase 3 — MCP + public API (~1-2 days):**
- `createMcpHandler` on the same Worker, `ask_tristan` tool, caps `{widgets:[]}`; optional MCP Apps `ui://` widgets. Strict per-client rate limits.

**Phase 4 — optional, apex SSH (`ssh tristantimblin.dev`):**
- Only if the vanity is worth ~$25+/mo: upgrade zone to Pro + Spectrum add-on. Either Spectrum SSH app → VPS IP (or → Tunnel → homelab), or the new Worker-origin TCP app → DO → Container running the SSH server (beta; deploys drop live connections; Pro's reported 10-concurrent-connection cap on SSH apps). Re-evaluate once Workers inbound TCP is GA and pricing for Pro is published.

Costs summary: Phase 0 $0; Phase 1 ~$5-8/mo + occasional patching; Phase 2 within Workers Paid; Phase 4 +$20-25/mo zone plan + Spectrum add-on (price unpublished for Pro/Business) — the only phase that materially changes the bill.
