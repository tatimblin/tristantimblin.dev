// The comb, live. Three jobs, all cheap:
//
//  1. NAME A PR DAY. Only the upstream PR days are interactive; every other
//     day is a picture (a day's language alone tells too little to be worth
//     a target). A mouse over a PR day's hex swaps the one label to its PR
//     icon and repo and shrinks the hex a little; leaving it puts the rest
//     state back. On touch the first tap on one selects it and turns the
//     label into its PR's link (a ≥24px target, where the hex is ~12px),
//     which a second tap, on either, opens; a tap elsewhere goes back to
//     rest. Focus on one (the keyboard) does the same as a hover. No
//     hit-testing: the PR days are links, and the browser's own hit test on
//     them (through the drift) is the one that counts.
//
//  2. DRIFT. On a fine pointer that can hover, and unless motion is reduced,
//     the whole comb eases up to 6px toward the pointer: ONE layer, ONE
//     transform (a style write a frame while it moves, no layout or paint).
//     The label never moves. The listeners exist only while the card is
//     active (ctx.activity: on screen, tab visible, motion allowed); the ease
//     runs on the page's frame loop (ctx.frame) and unregisters once it
//     settles, so an idle card asks for no frames. The layer is promoted
//     (`is-hot`, will-change) on pointerenter and demoted a second after it
//     settles home.
//
//  3. THE ENTRANCE (./replay.ts): the first time the page shows the card,
//     the comb replays the last fortnight up to today. Both of the above
//     wait for it.
//
// No network, no persisted state.
import type { WidgetContext } from "@whois/design-system/lib/widgets";
import { replay } from "./replay";
import type { ClientData } from "./shared";

/** The drift's reach, in CSS px. */
const MAX = 6;
/** Its ease: τ toward the pointer, and home. */
const TAU_IN = 90;
const TAU_HOME = 220;

export function mount(widget: HTMLElement, ctx: WidgetContext) {
	const { signal, frame, activity } = ctx;
	const layer = widget.querySelector<SVGSVGElement>("[data-gh-layer]");
	const label = widget.querySelector<HTMLAnchorElement>("[data-gh-label]");
	const rest = widget.querySelector<HTMLElement>("[data-gh-rest]");
	const day = widget.querySelector<HTMLElement>("[data-gh-day]");
	const t1 = widget.querySelector<HTMLElement>("[data-gh-t1]");
	const json = widget.querySelector<HTMLScriptElement>("[data-gh-data]");
	if (!layer || !label || !rest || !day || !t1 || !json) return;

	const data = JSON.parse(json.textContent ?? "{}") as ClientData;
	let replaying = false;

	// ── The label ────────────────────────────────────────────────────────
	// `a`: the PR day it names, or null for the rest state; `link`: whether
	// the label is that PR's link (a touch selection).
	let on: SVGAElement | null = null;
	let asLink = false;
	const show = (a: SVGAElement | null, link = false) => {
		if (replaying) return; // the entrance is playing: the card is inert
		if (a === on && link === asLink) return;
		on?.classList.remove("is-on");
		on = a;
		asLink = link;
		for (const k of ["href", "target", "rel", "aria-label"]) label.removeAttribute(k);
		rest.hidden = !!a;
		day.hidden = !a;
		if (!a) return;
		a.classList.add("is-on");
		t1.textContent = a.dataset.repo ?? "";
		if (link) {
			label.href = a.getAttribute("href") ?? "";
			label.target = "_blank";
			label.rel = "noopener";
			label.setAttribute("aria-label", a.getAttribute("aria-label") ?? "");
		}
	};
	const prDay = (t: EventTarget | null) => (t instanceof Element ? t.closest<SVGAElement>("a[data-i]") : null);

	// ── Pointer: hover on a mouse, tap-to-select on touch ────────────────
	let selected: SVGAElement | null = null;
	let lastType = "mouse";
	layer.addEventListener(
		"pointerover",
		(e) => {
			if (e.pointerType === "mouse") show(prDay(e.target));
		},
		{ signal, passive: true },
	);
	layer.addEventListener(
		"pointerout",
		(e) => {
			if (e.pointerType === "mouse" && !prDay(e.relatedTarget) && !selected) show(null);
		},
		{ signal, passive: true },
	);
	document.addEventListener(
		"pointerdown",
		(e) => {
			lastType = e.pointerType;
			// A press anywhere but a PR day or the label (the selection's link)
			// clears a touch selection: elsewhere on the page, or an ordinary day.
			const t = e.target as Element;
			if (selected && !prDay(t) && !(t instanceof Element && t.closest("[data-gh-label]"))) {
				selected = null;
				show(null);
			}
		},
		{ signal, passive: true },
	);
	document.addEventListener("keydown", () => (lastType = "keyboard"), { signal, passive: true });
	layer.addEventListener(
		"click",
		(e) => {
			if (replaying || lastType === "mouse" || lastType === "keyboard") return; // links just open
			const a = prDay(e.target);
			if (!a || a === selected) return; // a second tap on the selected day opens it
			e.preventDefault(); // the first selects; the label becomes the link
			selected = a;
			show(a, true);
		},
		{ signal },
	);
	// The keyboard: a focused PR day shows its label.
	layer.addEventListener("focusin", (e) => show(prDay(e.target)), { signal });
	layer.addEventListener("focusout", (e) => !selected && !prDay(e.relatedTarget) && show(null), { signal });

	// ── Drift ────────────────────────────────────────────────────────────
	const fine = matchMedia("(hover: hover) and (pointer: fine)");
	let cx = 0; // eased position, in [-1, 1]²
	let cy = 0;
	let tx = 0; // target
	let ty = 0;
	let tau = TAU_IN;
	let queued = false;
	let demote = 0;
	const step = (_time: number, delta: number) => {
		const k = 1 - Math.exp(-(delta || 16.7) / tau);
		cx += (tx - cx) * k;
		cy += (ty - cy) * k;
		const done = Math.abs(tx - cx) * MAX < 0.05 && Math.abs(ty - cy) * MAX < 0.05;
		if (done) {
			cx = tx;
			cy = ty;
		}
		const ox = cx * MAX;
		const oy = cy * MAX;
		layer.style.transform = ox || oy ? `translate3d(${ox.toFixed(2)}px,${oy.toFixed(2)}px,0)` : "";
		if (!done) return true;
		queued = false;
		if (!tx && !ty) demote = window.setTimeout(() => widget.classList.remove("is-hot"), 1000);
		return false;
	};
	const toward = (x: number, y: number, t: number) => {
		tx = x;
		ty = y;
		tau = t;
		if (!queued) {
			queued = true;
			frame(step);
		}
	};

	// The drift's listeners, only while wanted: the card active, motion
	// allowed, and a pointer that hovers. Stopping eases home.
	let stop: AbortController | null = null;
	const sync = () => {
		const want = !signal.aborted && !replaying && activity.animate && fine.matches;
		if (want && !stop) {
			stop = new AbortController();
			const o = { signal: stop.signal, passive: true };
			let card: DOMRect | null = null;
			widget.addEventListener(
				"pointerenter",
				(e) => {
					if (e.pointerType !== "mouse") return;
					clearTimeout(demote);
					widget.classList.add("is-hot");
					card = null;
				},
				o,
			);
			widget.addEventListener(
				"pointermove",
				(e) => {
					if (e.pointerType !== "mouse") return;
					const r = (card ??= widget.getBoundingClientRect());
					const clamp = (v: number) => Math.max(-1, Math.min(1, v * 2 - 1));
					toward(clamp((e.clientX - r.left) / r.width), clamp((e.clientY - r.top) / r.height), TAU_IN);
				},
				o,
			);
			widget.addEventListener("pointerleave", () => toward(0, 0, TAU_HOME), o);
			window.addEventListener("scroll", () => (card = null), o);
		} else if (!want && stop) {
			stop.abort();
			stop = null;
			if (cx || cy) toward(0, 0, 1);
		}
	};
	activity.subscribe(sync);
	fine.addEventListener("change", sync, { signal });
	// ── The entrance (./replay.ts): a fortnight stepped forward to today, as
	// the page first shows the card. Hover and drift wait for it to end.
	replaying =
		!!data.replay &&
		replay(widget, layer, data.replay, ctx, () => {
			replaying = false;
			// A mouse already resting on a PR day while it played: name it now,
			// without waiting for a move.
			const resting = layer.querySelector<SVGAElement>("a[data-i]:hover");
			if (resting && fine.matches) show(resting);
			sync();
		});
	signal.addEventListener("abort", () => {
		stop?.abort();
		clearTimeout(demote);
	});
	sync();
}
