// The card's entrance: the comb as it was a fortnight ago, stepped forward to
// today like a radar loop, history flowing outward along the spiral and each
// new day arriving at the centre. Run once a page load, as the page's reveal
// shows the card (src/lib/reveal.ts marks it data-reveal-state="in").
//
// Stepping the spiral is an index shift (slot j shows day j + k, k stepping
// from REPLAY_DAYS down to 0), so nothing moves: on each step every hex takes
// its new day's colour at once, a frame a day. The steps come quick at first
// and slow as they reach today.
//
// It is drawn on a <canvas> laid exactly over the comb, for the length of the
// entrance only: the SVG's fills are grouped one path per colour (~20 nodes),
// so it cannot recolour a single hex, and ~500 per-hex SVG nodes would cost
// the page its DOM budget and a style recalc a hex a step. The canvas is one
// batched redraw (a path a colour) each time a ring steps. While it runs the
// SVG is transparent under it (`is-replaying`), its PR links still in the tab
// order; focusing one ends it. When it ends, or anything stops it (the card
// goes inactive, the page is torn down, an error, a backstop timer), the
// canvas is removed and the SVG, which is the final state, shows: every way
// out lands on the real card. Without the script, or under reduced motion,
// it never starts.
import type { WidgetContext } from "@whois/design-system/lib/widgets";
import { centre, drawn, hexPath, R_DRAWN, R_TODAY, type Replay, spiral, VIEW_W } from "./shared";

/** The loop's length, after a beat for the card's own fade to begin. */
const DURATION = 1500;
const DELAY = 400;
/** The steps' spacing: with 14 steps, ~28ms between the first two, ~140ms
 *  before the last. */
const EASE = 1.6;
/** SYNC (false): every hex swaps on the same frame each step. STAGGER
 *  (true): each step ripples out from today a ring at a time, RING_DELAY
 *  apart, like a front crossing a radar map; the ~14 rings on a card take
 *  ~110ms, so the quick early steps overlap a little and none smears.
 *  Measured (desktop, 2x): SYNC is 16 redraws, ≤1.8ms each (3.2ms at 4x
 *  CPU throttle); STAGGER redraws every frame a wave is crossing, ~80
 *  redraws, ≤3.2ms each (3.7ms at 4x), ~80ms of script in all. */
const STAGGER = true;
const RING_DELAY = 8;
/** However it goes, the real card is back this long after the loop starts. */
const BACKSTOP = DURATION + DELAY + 2000;

/**
 * Sets the entrance up on a mounted card that has not been shown yet, and
 * returns whether it did. `done` runs once it has ended, however it ended.
 */
export function replay(
	widget: HTMLElement,
	layer: SVGSVGElement,
	streakEl: HTMLElement | null,
	r: Replay,
	{ frame, activity, signal }: WidgetContext,
	done: () => void,
): boolean {
	const root = document.documentElement;
	// Held back: the coordinator has the card pending (it stays hidden until
	// shown, however long), or it has not got to it and the page is still
	// armed (the head script disarms it after 3s if the coordinator never runs).
	const pending = () => {
		const state = widget.dataset.revealState;
		return state === "pending" || (state !== "in" && root.classList.contains("reveal-armed"));
	};
	if (!pending() || matchMedia("(prefers-reduced-motion: reduce)").matches) return false;
	const canvas = document.createElement("canvas");
	const ctx = canvas.getContext("2d");
	if (!ctx) return false;

	// The canvas takes the layer's box: its class, its scope and its sizing.
	for (const a of layer.getAttributeNames())
		if (a.startsWith("data-astro-cid") || a === "style") canvas.setAttribute(a, layer.getAttribute(a)!);
	canvas.className = "wx-gh-layer wx-gh-replay";
	canvas.setAttribute("aria-hidden", "true");
	layer.before(canvas);
	widget.classList.add("is-replaying");
	const final = streakEl?.textContent ?? "";

	let over = false;
	let stop: (() => void) | null = null;
	let backstop = 0;
	const finish = () => {
		if (over) return;
		over = true;
		stop?.();
		clearTimeout(backstop);
		watch.disconnect();
		canvas.remove();
		widget.classList.remove("is-replaying");
		if (streakEl) streakEl.textContent = final;
		done();
	};
	signal.addEventListener("abort", finish, { once: true });
	// The keyboard reaching a PR link (still in the tab order under the
	// canvas) ends it: what has focus must be what shows.
	widget.addEventListener("focusin", finish, { capture: true, signal });

	// The slots the comb draws, and what each day looks like, in this theme.
	const n = r.n;
	const fills = r.fills[root.dataset.theme === "dark" ? "dark" : "light"];
	const colour = fills.map(([c]) => c);
	const icon = fills.map(([, c]) => c);
	const code = (i: number) => (i < r.seq.length ? r.seq.charCodeAt(i) - 48 : 0);
	const axial = spiral(Math.max(0, r.seq.length - n));
	const pos = axial.map(([q, s]) => centre(q, s));
	const ringOf = axial.map(([q, s]) => Math.max(Math.abs(q), Math.abs(s), Math.abs(q + s)));
	const slots = pos.map(([x, y], j) => ({ j, x, y, ring: ringOf[j]! })).filter((c) => drawn(c.x, c.y));
	const rings = Math.max(0, ...slots.map((c) => c.ring)) + 1;
	const hex = new Path2D(hexPath(0, 0, R_DRAWN));
	// Today's slot, the centre, is always drawn grown (as the comb draws it).
	const big = new Path2D(hexPath(pos[0]?.[0] ?? 0, pos[0]?.[1] ?? 0, R_TODAY));
	const glyph = new Path2D(r.icon);
	const isz = r.iconSize;

	let scale = 0; // device px per unit
	// One step: day k back. Every slot takes its day's fill at once (a hard
	// update, no blending), batched: one path a fill, so a step is ~20 fills
	// however many hexes; then the PR icons on their days, and the streak.
	// `at[ring]` is the step each ring shows (days back): all the same in
	// SYNC, a wave in STAGGER.
	const draw = (at: readonly number[]) => {
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.clearRect(0, 0, canvas.width, canvas.height);
		const batch = new Map<number, Path2D>();
		for (const { j, x, y, ring } of slots) {
			const c = code(j + at[ring]!); // slot j holds day j + k
			let p = batch.get(c);
			if (!p) batch.set(c, (p = new Path2D()));
			p.addPath(hex, new DOMMatrix([1, 0, 0, 1, x, y]));
		}
		ctx.setTransform(scale, 0, 0, scale, 0, 0);
		for (const [c, p] of batch) {
			ctx.fillStyle = colour[c]!;
			ctx.fill(p);
		}
		ctx.fillStyle = colour[code(at[0]!)]!;
		ctx.fill(big);
		const g = (isz / 16) * scale;
		ctx.lineWidth = 0.5;
		for (const d of r.up) {
			// A PR day pops in on its step, then rides outward: it is in slot
			// d - k of whichever ring shows it there.
			const j = pos.findIndex((_, j) => d - j === at[ringOf[j] ?? 0]);
			if (j < 0) continue;
			const [x, y] = pos[j]!;
			ctx.fillStyle = ctx.strokeStyle = icon[code(d)]!;
			ctx.setTransform(g, 0, 0, g, (x - isz / 2) * scale, (y - isz / 2) * scale);
			ctx.fill(glyph);
			ctx.stroke(glyph);
		}
		// The streak steps with the centre (written only when it changes: each
		// write is a layout).
		const streak = (r.streaks[at[0]!] ?? 0).toLocaleString("en-US");
		if (streakEl && streakEl.textContent !== streak) streakEl.textContent = streak;
	};

	// Size the canvas to the comb's box (a read), then draw where it starts.
	frame(
		() => {
			const box = layer.getBoundingClientRect();
			const dpr = Math.min(devicePixelRatio || 1, 2);
			canvas.width = Math.max(1, Math.round(box.width * dpr));
			canvas.height = Math.max(1, Math.round(box.height * dpr));
			scale = canvas.width / VIEW_W;
			return false;
		},
		{ phase: "read" },
	);
	frame(() => {
		if (!over && scale) draw(Array(rings).fill(n));
		return false;
	});

	// Play once the page shows the card (or stops holding cards back at all).
	let started = false;
	const play = () => {
		if (started || over || pending()) return;
		started = true;
		// Shown while out of sight (a jump carried the page past it): no
		// entrance to watch, so straight to the real card.
		if (!activity.active) return finish();
		backstop = window.setTimeout(finish, BACKSTOP);
		// Step m (day n - m back) lands at DURATION · (m / n)^EASE: short
		// intervals first, lengthening into today. A frame draws only when the
		// step has changed, so the loop paints n + 1 times in all.
		let t0 = -1;
		const last = DURATION + (STAGGER ? (rings - 1) * RING_DELAY : 0);
		let shown = "";
		stop = frame((time) => {
			if (over) return false;
			if (t0 < 0) t0 = time + DELAY;
			const e = time - t0;
			// Each ring's step: the steps whose time (plus, staggered, the ring's
			// delay) has come.
			const at = Array.from({ length: rings }, (_, ring) => {
				const t = Math.min(1, Math.max(0, (e - (STAGGER ? ring * RING_DELAY : 0)) / DURATION));
				return n - Math.floor(n * t ** (1 / EASE) + 1e-9);
			});
			const key = at.join();
			try {
				if (key !== shown && scale) {
					shown = key;
					draw(at);
				}
			} catch (error) {
				finish();
				throw error;
			}
			if (e < last) return true;
			finish();
			return false;
		});
	};
	const watch = new MutationObserver(play);
	watch.observe(widget, { attributes: true, attributeFilter: ["data-reveal-state"] });
	watch.observe(root, { attributes: true, attributeFilter: ["class"] });
	// Out of sight (a hidden tab, scrolled away) it simply ends.
	activity.subscribe(({ active }) => started && !active && finish());
	return true;
}
