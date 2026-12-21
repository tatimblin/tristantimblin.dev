# How to add a widget

This runtime's only consumer is the sealed 2026 page (`src/2026/`, see its
README), so this is a record of how that page works: new cards don't go there.

A homepage card is a `<Widget>` (markup, rendered at build time) plus, if it
does anything in the browser, one script: `src/2026/widgets/<name>/client.ts`. The
runtime here (`widgets.ts`, `activity.ts`, `frame.ts`) decides when that script
loads and mounts, and keeps it from costing anything while nobody is looking.

## The pattern

1. **Markup.** `src/2026/widgets/<name>/<Name>.astro` renders the card, readable
   before (and without) any script:

   ```astro
   <Widget size="1x1" title="github" name="github" class:list={["wx-github", className]} {...rest}>
     <CardBody>…</CardBody>
   </Widget>
   ```

   No `<script>` in the component. Data the script needs goes in the markup
   (`data-*`, or a `<script type="application/json">`).

2. **Script.** `src/2026/widgets/<name>/client.ts` exports `mount`:

   ```ts
   import type { WidgetContext } from "@whois/design-system/lib/widgets";

   export function mount(el: HTMLElement, ctx: WidgetContext) {
     const button = el.querySelector("button")!;
     button.addEventListener("click", flip, { signal: ctx.signal });
     ctx.whileActive(() => ctx.frame(tick)); // continuous work: only while active
     return () => {}; // optional: undo what the signal can't
   }
   ```

   That's all. `src/2026/widgets/index.ts` finds every `*/client.ts` with
   `import.meta.glob`, so there is nothing to register; each is its own chunk,
   `widget-<name>` (astro.config.ts names them). The `name` prop must be
   the directory's name. A page that shows widgets imports the registry once
   in a `<script>` (`import "./widgets";`, as `src/2026/HomeLayout.astro` does).

## The contract

`mount(el, ctx)` runs once per page load for its card (the first load and
after every view-transition navigation; never twice for one card). It may
return a destroy, which runs before the next swap. `ctx`:

- **`ctx.signal`** — aborted on teardown. Pass it to every `addEventListener`
  and anything else that takes one; then most widgets need no destroy at all.
- **`ctx.frame(fn, { phase, fps })`** — a per-frame callback on the page's one
  rAF (`frame.ts`). `fn(time, delta)` returns `false` (or call the returned
  stop) to end it; it also ends with the card. Measure in `phase: "read"`,
  mutate in `"write"` (the default): every read in a frame runs before any
  write, so no widget forces a layout another dirtied. `fps` caps it. A
  callback that throws is dropped and reported; the others keep running.
- **`ctx.activity`** — `visible` (within a quarter screen of the viewport),
  `active` (and the tab visible), `animate` (and motion allowed);
  `.subscribe(fn)` for changes. Everything starts false.
- **`ctx.whileActive(start)`** — runs `start` each time the card becomes
  active and the stop it returns each time it stops being so, and on
  teardown. Put every loop,
  timer, clock and playing video here.

## Load modes (`<Widget load>`)

- **`near`** (default) — once the card is within a screen of the viewport,
  in an idle callback.
- **`idle`** — once the page has loaded, in an idle callback: for a card
  whose data should be live before it is seen (now playing's stream).
- **`eager`** — at once, ahead of the rest: only for a card on screen from the
  first frame (the videos card, parked in the opener).

Mounts run one at a time with a yield between them. A module that fails to
load, or a mount that throws, marks that card `data-widget-state="failed"` and
nothing else. The card walks `queued → loading → mounted | failed` in
`data-widget-state` and fires `widget:settled`; `whenMounted(el)` waits for it
(the page's reveal does, so no card fades in half-built).

## The entrance (`<Widget reveal>`)

Any card in a widget grid comes in by itself; a page marks nothing. `<Widget>`
renders `data-reveal`, and the site's coordinator (`src/2026/reveal.ts`, with
the motion in `src/2026/reveal.css`) fades it in once its top crosses the
in-view line and it has mounted, under a 600ms deadline. It is held until then
however long that takes; the page's 3s backstop is only for a coordinator that
never ran.

- **default** — as the card reaches the view. Cards that arrive together (a
  row, or whatever a jump lands on) stagger by `--reveal-stagger`, top to
  bottom and left to right by where the grid actually packed them, closing up
  to fit within three steps. A card a jump carries past the view is shown at
  once.
- **`eager`** — before it is reached, not part of any stagger: for a card
  whose own motion is its entrance (the videos card's dock).
- **`false`** — no entrance.

Loading is separate, but on the same mechanism: the observers in `activity.ts`
(one per margin and threshold, shared by the whole page). The load modes above
are one subscription, a screen ahead, so a card is built before it is shown;
the entrance is another, at the in-view line, through `arrivals()`, the
one-shot form that reports what came into view together. Don't start an
IntersectionObserver for a widget; take a subscription. Never hold a card's content
back for the entrance from inside the widget; key CSS on
`data-reveal-state="in"` if something must wait for it. A scripted entrance
(the Bay Wheels dial's run-up) watches that attribute from its `mount`, with
a MutationObserver, and lands on the built state on every way out.

## Containment (`<Widget contain>`)

- **`auto`** (default) — `contain: style`, and `content-visibility: auto`
  while the card is more than a screen away, so a far card's subtree costs no
  style, layout or paint. The runtime marks a card `data-widget-far` while it
  is beyond a screen (from its first observation, after the first paint), and
  the mark comes off before the card can be seen. (Not all the time:
  layout/paint containment pixel-snaps a card's contents, and the cards sit
  on fractional pixels — see widget-grid.css. A static card, with no `name`,
  is never marked, so never skipped.)
- **`layout`** — `contain: layout style`, always rendered: for a card whose
  content overhangs it (the videos card's ruler) and that is on its own
  compositing layer already.

A card's size comes from its size class and the grid, never from its
content — keep it that way; it is what makes the containment safe.

## Rules

- **No continuous work while inactive.** Off screen, in a background tab, or
  (for decoration) under reduced motion, a widget runs no frame callback, no
  interval, no playing media. Use `whileActive`; a finite animation the
  visitor started (a glide, a shuffle) may use `ctx.frame` directly.
- **Animate `transform` and `opacity` only.** Anything else re-lays out or
  repaints every frame. A scroll-linked effect is a CSS scroll-driven
  animation behind `@supports (animation-timeline: scroll())`, and an engine
  without it gets a static, complete page (`src/2026/StoriesHeading.css`,
  `src/2026/widgets/videos`).
- **Read, then write.** Measure in a `read` frame or a ResizeObserver, write
  in a `write` frame; never interleave.
- **No `requestAnimationFrame` of your own.** Use `ctx.frame` (or `onFrame`
  from `frame.ts` outside a widget), so the page has one loop that can stop.
- **No scroll-blocking listeners.** A `wheel`, `touchstart` or `touchmove`
  listener is `{ passive: true }` unless it must `preventDefault`, and then it
  goes on the smallest element that needs it, never on `window`.
- **Never resize the card from inside.** The grid sizes it.

The CSS lint holds the animation rule; the rest are review's to hold. (The
perf budgets that measured them on /2026 were retired with the page's
freeze; only the chat's gzip budget, `tests/chat-bundle.spec.ts`, remains.)

## The CSS lint

`tools/lint/composited.test.ts`, in `bun run test:unit`. Every `transition`,
`transition-property` and `@keyframes` in the widgets' and the theme's CSS
(`src/2026`, `src/chat`, `src/pages`, `src/styles`, `src/components`, `src/layouts`,
`theme`; stylesheets and `.astro` `<style>` blocks) may name only properties
the compositor can animate. A geometry property (width, height, top/left,
inset, margin, padding, block/inline-size, gap, font-size…, and
`transition: all`) fails it, unless it is in the file's `ALLOWED` list with
the reason it has to be. An allowlist entry the code no longer needs fails it
too.
