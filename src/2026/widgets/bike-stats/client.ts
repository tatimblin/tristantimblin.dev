// The Bay Wheels card's entrance. The card is drawn at its final reading at
// build time (./BikeStats.astro); this replays how it got there, once a page
// load, as the page's reveal first shows the card (src/2026/reveal.ts marks
// it data-reveal-state="in"):
//
//  - the odometer runs from 0 to where the last two weeks begin over ~3.4s
//    (the stretch before the record races by, then the months, eased out
//    to settle), then plays the last two weeks a day at a time: each ride's miles roll
//    on and rest, a day off just rests (./dial.ts milesAt);
//  - the split climbs from off the bottom edge to 9 o'clock with it, the
//    ridden violet rising behind it, while each scale turns, every frame, by
//    whatever puts the current reading at the split (./dial.ts turns);
//  - the speed "warms up" from 0 on a critically damped spring toward the
//    average of whichever month the odometer is in (bike-stats.ts steps),
//    the speed ring turning with it and its readout under the pill counting
//    with it, to settle on the month's;
//  - the tick at the split on each scale is activated, hopping tick to tick
//    as the scales turn: a hard switch, no fades;
//  - the long days' slivers are held back, and fade in as it settles:
//    ahead of the split, they would shade the lavender.
//
// Set up while the card is still held back (pending, invisible): the dial is
// put at its start, out of sight. It plays on the shared frame loop
// (ctx.frame) and unregisters when the spring settles. Every way out (the
// end, the card going out of sight or the tab hidden, teardown, an error, a
// backstop timer) lands on the final reading, which is also what the page is
// without the script; under reduced motion it never starts.
import type { WidgetContext } from "@whois/design-system/lib/widgets";
import type { SpeedStep } from "./bike-stats";
import { f, leadingZeros, milesAt, PITCH, revealEnd, SPEED_WHEELS, spring, turns, wheelPos, WHEELS } from "./dial";

/** However it goes, the final reading is back this long after the run's end. */
const BACKSTOP_MS = 3000;
/** How long a reveal waits on this card's activity to catch up (see play). */
const GRACE_MS = 250;

interface Data {
	miles: number;
	steps: SpeedStep[];
	recent?: number[];
}

/** Each moving layer is an <svg> turned by one CSS transform (./dial.ts layers). */
const turn = (els: SVGSVGElement[], deg: number) => {
	for (const el of els) el.style.transform = `rotate(${deg.toFixed(3)}deg)`;
};
/** The activated tick: the long or the short one shows, a hard switch. */
const showTick = (els: SVGSVGElement[], long: boolean) => {
	for (const el of els) el.style.opacity = el.hasAttribute("data-bw-long") === long ? "" : "0";
};

/** One of the two odometers (the miles, and the month's speed under them):
 *  sets it to a value, ghosting its leading zeros. */
function odometer(widget: HTMLElement, sel: string, n: number) {
	const wheels = [...widget.querySelectorAll<HTMLElement>(sel)];
	const cols = wheels.map((w) => w.firstElementChild as HTMLElement);
	let lead = -1;
	return (value: number, settled: boolean) => {
		const pos = wheelPos(value, settled, n);
		cols.forEach((c, i) => (c.style.transform = `translateY(${f(-pos[i]! * PITCH)}em)`));
		const z = leadingZeros(value, n);
		if (z === lead) return;
		lead = z;
		wheels.slice(0, n - 1).forEach((w, i) => w.classList.toggle("is-ghost", i < z));
	};
}

/** Puts the dial at a reading, `mi` miles at `speedNow` mph: every turning
 *  layer, the activated ticks and both odometers. */
function dialPainter(widget: HTMLElement, dial: HTMLElement, total: number) {
	const layer = (key: string) => [...dial.querySelectorAll<SVGSVGElement>(`[data-bw-turn="${key}"]`)];
	const [speed, miles, split, actS, actM] = [layer("speed"), layer("miles"), layer("split"), layer("actS"), layer("actM")];
	const milesOdo = odometer(widget, "[data-bw-wheel]", WHEELS);
	const speedOdo = odometer(widget, "[data-bw-speed]", SPEED_WHEELS);
	return (mi: number, speedNow: number, settled = false) => {
		const t = turns(mi, speedNow, total);
		turn(speed, t.speed);
		turn(miles, t.miles);
		turn(split, t.split);
		turn(actS, t.actS);
		turn(actM, t.actM);
		showTick(actS, t.sLong);
		showTick(actM, t.mLong);
		milesOdo(mi, settled);
		speedOdo(speedNow, settled);
	};
}

/** The run's course from the card's data: the miles where the last two weeks
 *  begin, the recent days, when it ends, the final speed, and the month's
 *  average speed at any mileage (bike-stats.ts steps). */
function course(data: Data) {
	const recent = data.recent ?? [];
	return {
		pre: data.steps[1]?.at ?? data.miles,
		recent,
		end: revealEnd(recent),
		mph: data.steps.at(-1)!.mph,
		speedAt: (mi: number) => {
			let cur = data.steps[0]!;
			for (const s of data.steps) if (mi >= s.at) cur = s;
			return cur.mph;
		},
	};
}

export function mount(widget: HTMLElement, { frame, activity, signal }: WidgetContext) {
	const dial = widget.querySelector<HTMLElement>("[data-bw-dial]");
	const json = widget.querySelector<HTMLScriptElement>("[data-bw-data]");
	if (!dial || !json) return;

	// Held back: the coordinator has the card pending (hidden until shown), or
	// has not got to it while the page is still armed (the head script
	// disarms it after 3s if the coordinator never runs).
	const root = document.documentElement;
	const pending = () => {
		const state = widget.dataset.revealState;
		return state === "pending" || (state !== "in" && root.classList.contains("reveal-armed"));
	};
	if (!pending() || matchMedia("(prefers-reduced-motion: reduce)").matches) return;

	const data = JSON.parse(json.textContent ?? "{}") as Data;
	const total = data.miles;
	if (!(total > 0) || !data.steps?.length) return;
	const { pre, recent, end, mph, speedAt } = course(data);
	const paint = dialPainter(widget, dial, total);
	const deep = dial.querySelector<SVGSVGElement>("[data-bw-deep]");

	// The start, while the card is still out of sight.
	paint(0, 0);
	if (deep) deep.style.opacity = "0";

	let over = false;
	let stop: (() => void) | null = null;
	let backstop = 0;
	let grace = 0;
	const finish = () => {
		if (over) return;
		over = true;
		stop?.();
		clearTimeout(backstop);
		clearTimeout(grace);
		watch.disconnect();
		paint(total, mph, true);
		if (deep) deep.style.opacity = "";
	};
	signal.addEventListener("abort", finish, { once: true });

	let started = false;
	let running = false;
	const play = () => {
		if (started || over || pending()) return;
		started = true;
		// The reveal and this card's activity watch the viewport separately, and
		// the reveal can report first (its asset already decoded, it marks the
		// card "in" in the same turn), so activity gets a moment to catch up.
		// Still out of sight after it (a jump carried the page past the card):
		// straight to the final reading.
		if (activity.active) run();
		else grace = window.setTimeout(finish, GRACE_MS);
	};
	const run = () => {
		if (running || over) return;
		running = true;
		clearTimeout(grace);
		backstop = window.setTimeout(finish, end * 1000 + BACKSTOP_MS);
		let t = 0;
		let x = 0; // the speed shown
		let v = 0; // and its rate
		stop = frame((_time, delta) => {
			if (over) return false;
			// Wall time, so a slow device plays at the same pace and the
			// backstop never cuts it short; a long stall is skipped.
			const dt = Math.min(delta / 1000, 0.25);
			t += dt;
			const mi = milesAt(t, total, pre, recent);
			const target = speedAt(mi);
			[x, v] = spring(x, v, target, dt);
			if (t >= end && Math.abs(x - target) < 0.004 && Math.abs(v) < 0.02) {
				finish();
				return false;
			}
			try {
				paint(mi, x);
			} catch (error) {
				finish();
				throw error;
			}
			return true;
		});
	};
	const watch = new MutationObserver(play);
	watch.observe(widget, { attributes: true, attributeFilter: ["data-reveal-state"] });
	watch.observe(root, { attributes: true, attributeFilter: ["class"] });
	// In sight within the grace, it runs; out of sight, or the tab hidden, it
	// simply ends.
	activity.subscribe(({ active }) => started && (active ? run() : finish()));
}
