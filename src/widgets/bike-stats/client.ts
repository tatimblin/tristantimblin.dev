// The Bay Wheels card's entrance. The card is drawn at its final reading at
// build time (./BikeStats.astro); this replays how it got there, once a page
// load, as the page's reveal first shows the card (src/lib/reveal.ts marks
// it data-reveal-state="in"):
//
//  - the odometer runs from 0 to the lifetime miles over ~3.4s (the stretch
//    before the record races by, then the months, eased out to settle);
//  - the split climbs from off the bottom edge to 9 o'clock with it, the
//    ridden violet rising behind it, while each scale turns, every frame, by
//    whatever puts the current reading at the split (./dial.ts turns);
//  - the speed "warms up" from 0 on a critically damped spring toward the
//    average of whichever month the odometer is in (bike-stats.ts steps);
//  - the tick at the split on each scale is activated, hopping tick to tick
//    as the scales turn: a hard switch, no fades.
//
// Set up while the card is still held back (pending, invisible): the dial is
// put at its start, out of sight. It plays on the shared frame loop
// (ctx.frame) and unregisters when the spring settles. Every way out (the
// end, the card going out of sight or the tab hidden, teardown, an error, a
// backstop timer) lands on the final reading, which is also what the page is
// without the script; under reduced motion it never starts.
import type { WidgetContext } from "@whois/design-system/lib/widgets";
import type { SpeedStep } from "./bike-stats";
import { f, leadingZeros, milesAt, PITCH, REVEAL_S, spring, turns, wheelPos } from "./dial";

/** However it goes, the final reading is back this long after it starts. */
const BACKSTOP_MS = REVEAL_S * 1000 + 3000;

interface Data {
	miles: number;
	mph: number;
	steps: SpeedStep[];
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
	const pre = data.steps[1]?.at ?? total;
	const speedAt = (mi: number) => {
		let cur = data.steps[0]!;
		for (const s of data.steps) if (mi >= s.at) cur = s;
		return cur.mph;
	};

	// Each moving layer is an <svg> turned by one CSS transform (./dial.ts
	// layers): nothing inside an SVG is rewritten while this plays, so a frame
	// costs a style recalc and a repaint, never an SVG layout.
	const turned = (key: string) => [...dial.querySelectorAll<SVGSVGElement>(`[data-bw-turn="${key}"]`)];
	const L = {
		speed: turned("speed"),
		miles: turned("miles"),
		split: turned("split"),
		actS: turned("actS"),
		actM: turned("actM"),
	};
	const wheels = [...widget.querySelectorAll<HTMLElement>("[data-bw-wheel]")];
	const cols = wheels.map((w) => w.firstElementChild as HTMLElement);

	const set = (els: SVGSVGElement[], deg: number) => {
		const t = `rotate(${deg.toFixed(3)}deg)`;
		for (const el of els) el.style.transform = t;
	};
	// The activated tick: the long or the short one shows, a hard switch.
	const show = (els: SVGSVGElement[], long: boolean) => {
		for (const el of els) el.style.opacity = el.hasAttribute("data-bw-long") === long ? "" : "0";
	};

	let lead = -1;
	const paint = (mi: number, mph: number, settled = false) => {
		const t = turns(mi, mph, total);
		set(L.speed, t.speed);
		set(L.miles, t.miles);
		set(L.split, t.split);
		set(L.actS, t.actS);
		set(L.actM, t.actM);
		show(L.actS, t.sLong);
		show(L.actM, t.mLong);
		const pos = wheelPos(mi, settled);
		cols.forEach((c, i) => (c.style.transform = `translateY(${f(-pos[i]! * PITCH)}em)`));
		const z = leadingZeros(mi);
		if (z !== lead) {
			lead = z;
			wheels.slice(0, 5).forEach((w, i) => w.classList.toggle("is-ghost", i < z));
		}
	};

	// The start, while the card is still out of sight.
	paint(0, 0);

	let over = false;
	let stop: (() => void) | null = null;
	let backstop = 0;
	const finish = () => {
		if (over) return;
		over = true;
		stop?.();
		clearTimeout(backstop);
		watch.disconnect();
		paint(total, data.mph, true);
	};
	signal.addEventListener("abort", finish, { once: true });

	let started = false;
	const play = () => {
		if (started || over || pending()) return;
		started = true;
		// Shown while out of sight (a jump carried the page past it): straight
		// to the final reading.
		if (!activity.active) return finish();
		backstop = window.setTimeout(finish, BACKSTOP_MS);
		let t = 0;
		let x = 0; // the speed shown
		let v = 0; // and its rate
		stop = frame((_time, delta) => {
			if (over) return false;
			// Wall time, so a slow device plays at the same pace and the
			// backstop never cuts it short; a long stall is skipped.
			const dt = Math.min(delta / 1000, 0.25);
			t += dt;
			const mi = milesAt(t, total, pre);
			const target = speedAt(mi);
			[x, v] = spring(x, v, target, dt);
			if (t >= REVEAL_S && Math.abs(x - target) < 0.004 && Math.abs(v) < 0.02) {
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
	// Out of sight, or the tab hidden: it simply ends.
	activity.subscribe(({ active }) => started && !active && finish());
}
