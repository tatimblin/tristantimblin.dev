# B. Widget UI: generative-UI protocols, dual DOM/ANSI rendering, interaction

Researched 2026-12-12. Context: the "ask Tristan" chat streams NDJSON (`text`, `tool`, `widget`, `heading`, `doodle`, `suggest`, `done`). The web client draws it in xterm.js with widgets as DOM pinned over blank rows through decorations. An SSH frontend comes later.

## 1. The established protocols

### Vercel AI SDK: UI message stream with typed tool parts and data parts
- **Wire format:** SSE with one JSON part per event (`start`, `text-start/-delta/-end` keyed by `id`, `tool-input-start/-delta/-available`, `tool-output-available`, `tool-output-denied`, `tool-approval-request`, `data-<name>`, `finish`, `error`, `abort`), then `[DONE]`. Custom backends send `x-vercel-ai-ui-message-stream: v1`. https://ai-sdk.dev/docs/ai-sdk-ui/stream-protocol
- **Widget model:** a registered renderer. The server sends typed data (`data-weather` `{...}`, or a tool's typed output), and the client switches on `part.type` to choose a component it already has. There is no UI description on the wire.
- **Streaming and updates:** a data part with an `id` is **reconciled in place** ("Same ID = update existing part"), so one part can move from `status:'loading'` to its result. `transient` parts reach the client (`onData`) without entering history. https://ai-sdk.dev/docs/ai-sdk-ui/streaming-data. Tool parts carry their lifecycle state (input streaming, input available, output available, output error).
- **Security:** only typed data crosses the wire. The client's code does the rendering.
- **Fit:** **high.** It is close to our NDJSON already. Adopt its ideas (id reconciliation, a lifecycle state per part, `data-<kind>` namespacing). Its wire format and React hooks we don't need.

### MCP Apps (SEP-1865; spec 2026-01-26; grew out of mcp-ui and the OpenAI Apps SDK)
- **Widget model:** **sandboxed HTML.** A tool's `_meta.ui.resourceUri` points to a `ui://` resource of type `text/html;profile=mcp-app`. The host renders it in a sandboxed iframe on a separate origin behind a proxy, with CSP built from declared domains (`connect-src 'none'` by default).
- **Streaming:** the host pushes `ui/notifications/tool-input-partial` (repeatedly), then `tool-input`, then `tool-result` or `tool-cancelled`. The view can call `tools/call`, `ui/message` (post a follow-up into the chat), `ui/open-link` and `ui/notifications/size-changed`. Display modes are inline, fullscreen and pip.
- **Fallback rule worth copying:** "tools should always return a meaningful `content` array", and servers should register text-only variants for hosts without UI support.
- Spec: https://raw.githubusercontent.com/modelcontextprotocol/ext-apps/main/specification/2026-01-26/apps.mdx ; SEP: https://modelcontextprotocol.io/seps/1865-mcp-apps-interactive-user-interfaces-for-mcp ; Claude shipped it on 2026-01-26: https://claude.com/blog/interactive-tools-in-claude
- **Fit: low for us.** It was built for untrusted third-party UI inside someone else's host. We own both ends, iframes per widget are heavy, and arbitrary HTML can't be drawn over SSH. Borrow three things only: the text fallback is required, `ui/message` maps to our clickable follow-ups, and `size-changed` maps to widget height negotiation.

### OpenAI Apps SDK
- The same sandboxed-HTML model (`text/html+skybridge` template; `_meta["openai/outputTemplate"]`; the widget reads `window.openai.toolOutput` = `structuredContent`), now converging on MCP Apps (migration guide: https://apps.extensions.modelcontextprotocol.io/api/documents/migrate-openai-app.html). Reference: https://developers.openai.com/apps-sdk/reference
- One useful idea: split the tool result into `structuredContent` (the widget and the model both read it), `content` (text for the model and for fallback) and `_meta` (widget only, hidden from the model). **Fit: low**, for the same reasons as MCP Apps.

### Google A2UI (v1.0 announced 2026-11; v0.9 before that)
- **Widget model:** a **declarative JSON component tree drawn from a catalog the client trusts.** Agent→renderer messages are `createSurface{surfaceId,catalogId}`, `updateComponents{surfaceId,components[]}`, `updateDataModel{surfaceId,path,value}`, `deleteSurface`, plus function calls in 1.0. Components form a **flat adjacency list** (`{"id":"root","component":"Column","children":[...]}`) and bind data with JSON Pointer `{"@path":"/employees/0/name"}`. Renderer→agent messages are `action{name,surfaceId,sourceComponentId,context,userMessage?}`.
- **Streaming:** progressive. Components arrive in any order, missing references render as placeholders, and the UI paints once `root` exists. The data model is upserted by path.
- **Security:** the agent sends no code, only components from the negotiated catalog, validated by JSON Schema. https://a2ui.org/specification/v1.0-a2ui/ , https://github.com/google/A2UI , https://developers.googleblog.com/a2ui-10-build-delightful-fast-reliable-agentic-experiences/
- **Fit: medium.** It is a good model if the *LLM* should compose layouts. Our widgets are produced by deterministic tools per data source, so a full component tree is more than we need. Copy the separation of `data` from presentation and the catalog-id versioning.

### AG-UI (CopilotKit)
- An event protocol, not a UI format: `TEXT_MESSAGE_*`, `TOOL_CALL_START/ARGS/END/RESULT`, `STATE_SNAPSHOT`, `STATE_DELTA` (RFC 6902 JSON Patch), `ACTIVITY_SNAPSHOT/DELTA` (typed, id-keyed activity payloads patched in place), `CUSTOM`, `RAW`, `RUN_*`. https://docs.ag-ui.com/sdk/js/core/events.md
- On generative UI, CopilotKit renders a registered component per tool call (`useRenderTool`) and also carries A2UI.
- **Fit: medium.** Its **snapshot + JSON-Patch delta keyed by id** is the cleanest way to update a widget while it streams (a now-playing progress bar, for example). The full protocol is more than we need.

### json-render (vercel-labs, 2026)
- **Catalog + registry + spec.** `defineCatalog(schema,{components:{Card:{props: z.object(...), slots, description}}, actions})`; `defineRegistry(catalog,{components})` binds each entry to a real renderer; the spec is a flat `{root, elements:{id:{type,props,children}}}`; `catalog.prompt()` generates the system prompt; the spec streams as JSONL patches (`useUIStream`). https://github.com/vercel-labs/json-render , https://www.infoq.com/news/2026/03/vercel-json-render
- **It ships one spec to many renderers**: React/Vue/Svelte, React Native, email/PDF, Slack/Discord cards, and **Ink (`@json-render/ink`) for terminals**, plus a native TUI. That is direct evidence that one spec can become DOM and also terminal output.
- **Fit: medium-high as a design reference**, and possibly as a dependency if we later want LLM-composed layouts. Its zod-catalog and registry split is the pattern to copy.

### Anthropic
- Anthropic publishes no generative-UI format of its own. Its public direction is MCP Apps (interactive connectors in Claude, 2026-01-26). For tool output, the Claude API guidance is to return structured tool results the model can read and to keep UI concerns in your own app. Nothing here contradicts the design below.

## 2. Declarative catalog or registered renderers?

**Recommendation: registered renderers keyed by `kind`, each with a zod schema for its data.** The model never writes widget JSON. Tools emit widgets from data. Reasons:
- Widgets come per data source (Spotify, GitHub, AMC, pageviews…), from deterministic server code. The model picks *which tool to call*, not the layout, and a generic tree (A2UI, json-render) adds tokens, failure modes and prompt surface with nothing to gain.
- Each `kind` needs a hand-tuned **ANSI** renderer as well as a DOM one. That is far easier to do well for 8–12 semantic widgets than for a generic Row/Column/Text tree, whose terminal layout you would end up writing as a flexbox engine.
- Keep a **small set of primitive kinds** (`stat`, `list`, `sparkline`, `bars`, `media`, `card`, `map`, `timeline`) that data sources reuse. That is "a catalog" at the granularity of meaning (A2UI's trusted-catalog idea) without the tree. If LLM-composed layouts are ever wanted, add one `kind:"layout"` whose children are other widget specs (a flat adjacency list in the A2UI and json-render style) or adopt json-render then.

**Versioning:** `kind` plus an integer `v` (`{"kind":"sparkline","v":1}`). This is A2UI's catalogId idea at widget granularity. A breaking change to the data shape bumps `v`. The registry can hold `sparkline@1` and `@2` together, so cached transcripts and old SSH clients keep working. Put a protocol version on the stream's first event (like the AI SDK's `x-vercel-ai-ui-message-stream: v1`).

**Validation:** a zod v4 `discriminatedUnion("kind", …)` shared by server and client (it lives in the core package). **Validate on the server before emitting** (a bad widget is our bug, so fail loudly in tests) and `safeParse` on the client (a stale client may not know the kind). `z.toJSONSchema()` produces docs or tool output schemas if needed.

**Graceful fallback (the MCP Apps rule):** every widget event carries a required `text` field, a plain multi-line summary the server builds from the same data. On an unknown kind, an unknown `v`, a parse failure or a renderer exception, the client renders `text` in a plain box. That same `text` is the accessible name and the SSH last resort, and it goes into the model's context so the model can talk about what the visitor sees.

## 3. Dual rendering: one spec, DOM and ANSI

### Prior art
- **json-render:** one zod-validated spec feeds React and also Ink/TUI renderers. It is the closest match.
- **Rich/Textual:** renderables implement one protocol (`__rich_console__`) and the same app runs in a terminal or, through **textual-serve**, in a browser (which itself uses xterm.js). App calls like "open URL" are relayed to the browser. https://textual.textualize.io/blog/2024/09/08/towards-textual-web-applications/ , https://github.com/Textualize/textual-serve . Lesson: a terminal-first renderer that also runs in a browser is proven, but the browser result looks like a terminal and inherits a terminal's a11y and mobile limits.
- **Charm (Bubble Tea, Lip Gloss v2, Wish v2):** the standard stack for SSH apps (terminal.shop). Wish v2 runs a Bubble Tea program per SSH session with the client's TERM and window size, so colour detection must use the session's env. https://pkg.go.dev/charm.land/wish/v2 , https://newreleases.io/project/github/charmbracelet/wish/release/v2.0.0 . If the SSH server is in TS, the equivalents are `ssh2` plus Ink or a plain string renderer.
- **Warp:** a **BlockList** that interleaves terminal-grid blocks with rich UI blocks in one list, instead of one tall cell grid. https://www.warp.dev/blog/block-model-behind-warps-agentic-development-environment , https://warp.dev/blog/how-warp-works . This is the model a DOM transcript reproduces.
- **Terminal graphics:** sparklines from `▁▂▃▄▅▆▇█`; bars from eighth blocks `▏▎▍▌▋▊▉█`; line charts from braille (2×4 dots per cell, the drawille and asciichart approach); boxes from box-drawing characters. Hyperlinks use OSC 8 (iTerm2, Ghostty, Kitty, WezTerm, recent gnome-terminal and Konsole; never PuTTY); xterm.js handles them through `linkHandler`. https://xtermjs.org/docs/guides/link-handling/ . Images use sixel, the iTerm2 IIP (https://iterm2.com/documentation-images.html) or Kitty graphics; `@xterm/addon-image` decodes sixel and IIP in a worker but is tied to xterm minor versions. Support is patchy, so treat images as an opt-in enhancement.

### Keep xterm.js or move to a DOM transcript styled as a terminal?
| | xterm.js plus pinned decorations | DOM transcript (terminal-styled) |
|---|---|---|
| Accessibility | `screenReaderMode` is opt-in, a parallel per-row DOM built for NVDA, with reported reflow costs; widgets sit outside its a11y tree | native semantics: `role=log`, `aria-live`, headings, buttons, lists |
| Resize and reflow | the buffer reflows on resize but decorations are pinned to markers on *blank rows* sized in cells, so a widget's height has to be recomputed in rows and wrapped text shifts under it | normal CSS flow, nothing to sync |
| Selection and copy | canvas/WebGL selection, poor on mobile (xterm.js #3727, #5377) | native, works on touch |
| Mobile | virtual keyboard and IME are awkward in xterm's hidden textarea | a normal `<input>`/`<textarea>` |
| Find in page, SEO, reader mode | no | yes |
| Authenticity | real escape codes, the same bytes as SSH | the look is CSS (mono grid, `ch`-unit layout, a block cursor); the *ANSI preview* can still be xterm |

**Recommendation:** make the **web chat a DOM transcript styled as a terminal** (the Warp block-list model). Each event becomes a block: text in `<p>`s with streaming deltas, a tool line, a widget `<figure>`, chips as `<button>`s. Monospace grid tokens come from the design system. **Keep xterm.js only where real bytes matter:** a dev and test page that runs the SSH/ANSI renderer's output through xterm.js (headless xterm for snapshot tests) so the terminal path is exercised without an SSH client. The pinned-decoration approach fights xterm on reflow, a11y and mobile, three things this site already cares about. If the xterm look must stay, the fallback is to render widgets *inside* the buffer with the ANSI renderer (true dual rendering, a single code path) and drop DOM overlays.

## 4. Interaction patterns
- **Clickable follow-ups:** one action union shared by every surface: `{type:"ask", prompt}` (like MCP Apps' `ui/message` and A2UI's `action.userMessage`), `{type:"open", href}` (`ui/open-link`), `{type:"tool", name, args}` (like MCP Apps' view `tools/call`, limited to an allowlist, which makes it a widget-triggered fetch without the LLM, for example "show more commits"). DOM shows buttons and links. ANSI shows numbered refs (`[1] last week's runs`) the visitor types as `1`, with OSC 8 on hrefs plus a URL footnote when OSC 8 is missing. Inline clickable phrases in `heading` use the same action union.
- **Loading skeletons:** emit the widget **at tool start** with `status:"loading"` and its `kind` (and optionally a `skeleton` hint: rows, height), then **reconcile by the same `id`** to `ready` or `error` (AI SDK data-part reconciliation, AG-UI ACTIVITY_SNAPSHOT). DOM draws a shimmer at the final size so nothing shifts. ANSI draws a one-line spinner (`⠋ fetching now-playing…`) that is overwritten in place (cursor-up and clear line) on a TTY, or prints the final widget when not a TTY.
- **Live updates:** `widget-patch {id, patch:[JSON Patch]}` for widgets that tick (now-playing progress), the AG-UI STATE_DELTA pattern. Use it sparingly. SSH redraws only if the widget is still within the bottom N rows, otherwise it is skipped.
- **Progressive disclosure:** `list` takes `items` plus `more?: Action` (usually `tool`). DOM shows "show N more"; ANSI shows the first k rows and "+N more [2]". Long text folds behind `<details>` on the web and is truncated with a ref in ANSI. The `tool` event line can expand to show its arguments and timing.
- **Doodles:** keep `doodle {target: widgetId, …}` as decoration attached to an id. The ANSI renderer drops it, or appends a one-line glyph caption.

## 5. Recommended design

### Events (NDJSON, one object per line, `v:1` on the first)
```jsonc
{"type":"start","v":1,"messageId":"m1"}
{"type":"text","id":"t1","delta":"Here's what I've been listening to"}      // append by id
{"type":"tool","id":"c1","name":"spotify.recent","state":"running","label":"checking Spotify"}
{"type":"widget","id":"w1","tool":"c1","kind":"media","v":1,"status":"loading"}
{"type":"tool","id":"c1","state":"done","ms":412}
{"type":"widget","id":"w1","kind":"media","v":1,"status":"ready",
  "data":{ /* zod-validated per kind@v */ },
  "text":"Now playing: Song — Artist (2:14/3:40)",      // REQUIRED fallback / a11y / model context
  "actions":[{"label":"more like this","type":"ask","prompt":"What else…"}]}
{"type":"widget-patch","id":"w1","patch":[{"op":"replace","path":"/data/position","value":135}]}
{"type":"heading","id":"h1","runs":[{"text":"I mostly "},{"text":"write Go","action":{"type":"ask","prompt":"…"}}]}
{"type":"doodle","id":"d1","target":"w1","sticker":"star"}
{"type":"suggest","items":[{"label":"…","action":{"type":"ask","prompt":"…"}}]}
{"type":"error","id":"w1","message":"…"}   // or widget status:"error"
{"type":"done"}
```
Rules: every part has an `id`; the same id means update in place; unknown `type` is ignored; unknown `kind@v` renders `text`. This maps cleanly onto AI SDK parts if we ever adopt `useChat`.

### Widget definition (one module per kind, in the shared core)
```ts
export const sparkline = defineWidget({
  kind: "sparkline", v: 1,
  schema: z.object({ title: z.string(), values: z.array(z.number()).max(120),
                     unit: z.string().optional(), caption: z.string().optional() }),
  text: d => `${d.title}: ${summary(d.values)}${d.unit ?? ""}`,          // plain fallback
  ansi: (d, ctx /* {width, color: 'none'|'16'|'256'|'truecolor', osc8, unicode} */) => string[],
  // DOM renderer registered separately on the web side (keeps the server bundle DOM-free):
});
// web: registerDom("sparkline", 1, (el, data, ctx) => { … return { update(data), destroy() } })
```
- **Registry:** `Map<"kind@v", {schema, text, ansi, dom?}>`. The server imports `schema/text/ansi` only, and the web imports `schema/dom` (with `ansi` too, for the xterm preview page). Data sources map tool output to an existing primitive kind. A new kind is needed only for a genuinely new visual (it passes the design system's "expand the package" gate).
- **DOM renderers** reuse `@whois/design-system` components and tokens, and the homepage widgets where they overlap (the now-playing tile, the GitHub card).
- **ANSI renderer contract:** pure, deterministic, width-aware (measure with `string-width`; never exceed `ctx.width`; reflow by re-rendering on SIGWINCH and not by re-wrapping output). Degrade colour (truecolor → 256 → 16 → none; honour `NO_COLOR` and the session TERM/COLORTERM) and glyphs (`unicode:false` swaps braille and blocks for ASCII `.:-=+*#`). Use box-drawing borders echoing the design system's dashed edges (`┄`/`╌`). Links are OSC 8 when supported and otherwise numbered footnotes. Images are off by default, with sixel/Kitty behind capability detection. Snapshot-test each `ansi()` at widths 40, 80 and 120, and with `color:none`.

### Avoid
- **LLM-authored widget JSON or HTML.** Tools build widgets from data. The model sees `text`, not specs.
- **Sandboxed iframes or MCP Apps for first-party widgets:** heavy, no terminal story. Revisit only if third-party widgets are ever embedded.
- **DOM overlays pinned to blank xterm rows** as the long-term web renderer: fragile on reflow, invisible to screen readers, poor on mobile.
- **Generic layout trees** (Row/Column) before there is a need. Semantic kinds render far better in ANSI.
- **Widgets without a `text` fallback**, unversioned shapes, and client-only validation.
- **Coupling `ansi()` to a TTY library.** Return `string[]` lines so the SSH server, the xterm preview and the tests all share it. Ink or Bubble Tea can host those lines later.
