// The card's entrance: the comb as it was a fortnight ago, stepped forward to
// today like a radar loop, history flowing outward along the spiral and each
// new day arriving at the centre. Run once a page load, as the page's reveal
// shows the card (src/2026/reveal.ts marks it data-reveal-state="in").
//
// Stepping the spiral is an index shift (slot j shows day j + k, k stepping
// from REPLAY_DAYS down to 0), so nothing moves: on each step a hex takes its
// new day's colour at once, no fade, each step a front rippling out from
// today a ring at a time, scattered a little hex by hex (a drizzle, seeded,
// the same every load). The steps come quick at first and crawl as they
// reach today; the label names each day on its beat.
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
import { centre, drawn, hexPath, R_DRAWN, type Replay, spiral, VIEW_W } from "./shared";

/** A beat for the card's own fade to begin. */
const DELAY = 400;
/** The steps' spacing, the BEAT: a long tail. Each interval is GROW times
 *  the one before, the last LAST ms, so over a fortnight the first days
 *  flick by ~20ms apart and the last few crawl in; ~3.2s of beats in all,
 *  the comb settled by ~3.7s (stepTimes, and the scatter below). */
const LAST = 850;
const GROW = 1.36;

/** When step m (1…n) reaches today's ring, in ms from the start. */
export function stepTimes(n: number): number[] {
	const times: number[] = [];
	let t = 0;
	for (let i = 0; i < n; i++) times.push((t += LAST / GROW ** (n - 1 - i)));
	return times;
}
/** Each step ripples out from today a ring at a time, RING_DELAY apart,
 *  like a front crossing a radar map; the ~14 rings on a card take ~110ms,
 *  so the quick early steps overlap a little and none smears. */
const RING_DELAY = 8;

/** THE SCATTER: within a step, each hex swaps a little after its ring's
 *  time, by a fixed share of the room before the next beat, so a step lands
 *  as a drizzle rather than a hard front, still flowing outward. The share
 *  is the slot's own, seeded from its index (the same every load), in one
 *  of BUCKETS steps (a redraw groups whole buckets, never a hex at a time);
 *  the most it reaches grows from SCATTER[0] of the room on the quick early
 *  steps to SCATTER[1] in the slow tail. Still hard swaps, no fades.
 *  Measured (desktop, 2x): a redraw a frame while it plays, ~220 in all,
 *  ≤2ms each, ~40ms of drawing (~60ms at 4x CPU throttle). */
const BUCKETS = 8;
const SCATTER = [0.2, 0.55] as const;

/** A slot's bucket, 0…BUCKETS-1: a fixed hash of its index. */
export const bucketOf = (j: number) => {
	let x = Math.imul(j + 1, 0x9e3779b1);
	x = Math.imul(x ^ (x >>> 15), 0x85ebca6b);
	return ((x ^ (x >>> 13)) >>> 0) % BUCKETS;
};

/** When step m (0-based) reaches a slot in this ring and bucket, in ms
 *  from the start: the beat, the ring's delay, and the bucket's share of
 *  the room before the next beat (the last step's room: its own interval).
 *  Each slot's times still rise step on step: the scatter never reaches
 *  the next beat. */
export function swapTimes(times: readonly number[]) {
	const n = times.length;
	return (m: number, ring: number, bucket: number) => {
		const room = m < n - 1 ? times[m + 1]! - times[m]! : times[m]! - (times[m - 1] ?? 0);
		const share = SCATTER[0] + (SCATTER[1] - SCATTER[0]) * (n > 1 ? m / (n - 1) : 1) ** 2;
		return times[m]! + ring * RING_DELAY + (bucket / (BUCKETS - 1)) * share * room;
	};
}

/** The label skips a beat that the next follows within this (ms): a
 *  flicker of text is not read, and each change is a layout. */
const MERGE = 50;

/** However it goes, the real card is back this long after the loop starts
 *  (the comb has settled by ~3.7s). */
const BACKSTOP = DELAY + 6000;

/**
 * Sets the entrance up on a mounted card that has not been shown yet, and
 * returns whether it did. `day(k)` runs on the beat the centre steps to the
 * day k back (the label follows it), from n down to 0 (quick beats merged);
 * `done` once it has ended, however it ended.
 */
export function replay(
	widget: HTMLElement,
	layer: SVGSVGElement,
	r: Replay,
	{ frame, activity, signal }: WidgetContext,
	day: (k: number) => void,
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
	const slots = pos
		// The centre swaps on the beat, with the label.
		.map(([x, y], j) => ({ j, x, y, ring: ringOf[j]!, b: j === 0 ? 0 : bucketOf(j) }))
		.filter((c) => drawn(c.x, c.y));
	const rings = Math.max(0, ...slots.map((c) => c.ring)) + 1;
	// Each slot's hexagon, built once: a redraw only gathers them by colour.
	const shape = slots.map(({ x, y }) => new Path2D(hexPath(x, y, R_DRAWN)));
	const glyph = new Path2D(r.icon);
	const isz = r.iconSize;

	let scale = 0; // device px per unit
	// One step: day k back. Every slot takes its day's fill at once (a hard
	// update, no blending), batched: one path a fill, so a step is ~20 fills
	// however many hexes; then the PR icons on their days.
	// `at[ring * BUCKETS + bucket]` is the step each ring's bucket shows
	// (days back): the front, scattered.
	const draw = (at: readonly number[]) => {
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.clearRect(0, 0, canvas.width, canvas.height);
		const batch = new Map<number, Path2D>();
		slots.forEach(({ j, ring, b }, k) => {
			const c = code(j + at[ring * BUCKETS + b]!); // slot j holds day j + k
			let p = batch.get(c);
			if (!p) batch.set(c, (p = new Path2D()));
			p.addPath(shape[k]!);
		});
		ctx.setTransform(scale, 0, 0, scale, 0, 0);
		for (const [c, p] of batch) {
			ctx.fillStyle = colour[c]!;
			ctx.fill(p);
		}
		const g = (isz / 16) * scale;
		ctx.lineWidth = 0.5;
		for (const d of r.up) {
			// A PR day pops in on its step, then rides outward: it is in slot
			// d - k of whichever ring and bucket show it there.
			let j = -1;
			for (let x = 0; x < at.length && j < 0; x++) {
				const slot = d - at[x]!;
				if (slot >= 0 && ringOf[slot] === ((x / BUCKETS) | 0) && (slot && bucketOf(slot)) === x % BUCKETS) j = slot;
			}
			if (j < 0) continue;
			const [x, y] = pos[j]!;
			ctx.fillStyle = ctx.strokeStyle = icon[code(d)]!;
			ctx.setTransform(g, 0, 0, g, (x - isz / 2) * scale, (y - isz / 2) * scale);
			ctx.fill(glyph);
			ctx.stroke(glyph);
		}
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
		if (!over && scale) draw(Array(rings * BUCKETS).fill(n));
		if (!over) day(n);
		return false;
	});

	// Play once the page shows the card (or stops holding cards back at all).
	let started = false;
	const play = () => {
		if (started || over || pending()) return;
		started = true;
		if (activity.active) return begin();
		// Not known to be in view yet. The reveal and the card's activity are
		// two observers that report in the same task, in either order, so a
		// card that a jump lands on can be shown a moment before its activity
		// hears that it is in view. Decided on the next frame, when both have
		// reported: shown while out of sight (a jump carried the page past it),
		// there is no entrance to watch, so straight to the real card.
		frame(
			() => {
				if (!over) (activity.active ? begin : finish)();
				return false;
			},
			{ phase: "read" },
		);
	};
	const begin = () => {
		backstop = window.setTimeout(finish, BACKSTOP);
		// Step m (day n - m back) is on the beat at times[m - 1]: short
		// intervals first, lengthening steeply into today. The label takes it
		// then; each ring's buckets swap after it (swapTimes). A frame draws
		// only when some bucket has stepped.
		let t0 = -1;
		const times = stepTimes(n);
		const swap = swapTimes(times);
		// Each ring's buckets' swap times, step by step: [ring * BUCKETS + b][m].
		const when = Array.from({ length: rings * BUCKETS }, (_, x) =>
			times.map((_, m) => swap(m, (x / BUCKETS) | 0, x % BUCKETS)),
		);
		const last = Math.max(...when.map((w) => w[n - 1]!));
		let shown = "";
		let beat = n;
		stop = frame((time) => {
			if (over) return false;
			if (t0 < 0) t0 = time + DELAY;
			const e = time - t0;
			// The beat: the label's day. Beats closer than MERGE to the next are
			// passed over (the label goes straight to the later day).
			let m = 0;
			while (m < n && times[m]! <= e) m++;
			while (m > 0 && m < n && times[m]! - times[m - 1]! < MERGE) m--;
			// Each ring's bucket: the steps whose swap time has come.
			const at = when.map((w) => {
				let k = 0;
				while (k < n && w[k]! <= e) k++;
				return n - k;
			});
			const key = at.join();
			try {
				if (n - m !== beat) day((beat = n - m));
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
