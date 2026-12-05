// The comb, live. Two jobs, both cheap:
//
//  1. NAME A DAY. A mouse over a day swaps the one label to it (its
//     language's swatch and name, or an upstream day's PR icon and repo)
//     and outlines it; a day with no commit language leaves the label at
//     rest, and so does leaving the card. No dates, no states. On
//     touch a tap does it instead: the first tap on an upstream day selects
//     it and turns the label into its PR's link (a ≥24px target, where the
//     hex is ~12px), which a second tap, on either, opens; a tap elsewhere on
//     the page goes back to rest. Focus on a PR day (the keyboard) shows its
//     label too. The days are hit-tested from the geometry that drew them
//     (./shared.ts), through the drift's current offset, so this agrees with
//     the browser's own hit test on the links.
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
// The days' languages arrive as JSON (./github.ts cardModel); no network,
// no persisted state.
import type { WidgetContext } from "@whois/design-system/lib/widgets";
import { replay } from "./replay";
import { cellAt, centre, type ClientData, hexPath, R_DRAWN, spiral, VIEW_W } from "./shared";

/** The drift's reach, in CSS px. */
const MAX = 6;
/** Its ease: τ toward the pointer, and home. */
const TAU_IN = 90;
const TAU_HOME = 220;

export function mount(widget: HTMLElement, ctx: WidgetContext) {
	const { signal, frame, activity } = ctx;
	const body = widget.querySelector<HTMLElement>("[data-gh-body]");
	const layer = widget.querySelector<SVGSVGElement>("[data-gh-layer]");
	const hov = widget.querySelector<SVGPathElement>("[data-gh-hov]");
	const label = widget.querySelector<HTMLAnchorElement>("[data-gh-label]");
	const rest = widget.querySelector<HTMLElement>("[data-gh-rest]");
	const day = widget.querySelector<HTMLElement>("[data-gh-day]");
	const sw = widget.querySelector<HTMLElement>("[data-gh-sw]");
	const t1 = widget.querySelector<HTMLElement>("[data-gh-t1]");
	const json = widget.querySelector<HTMLScriptElement>("[data-gh-data]");
	if (!body || !layer || !hov || !label || !rest || !day || !sw || !t1 || !json) return;

	const data = JSON.parse(json.textContent ?? "{}") as ClientData;
	let replaying = false;
	const cells = spiral(data.days.length);
	const index = new Map(cells.map(([q, r], i) => [`${q},${r}`, i]));
	const links = new Map(
		[...layer.querySelectorAll<SVGAElement>("a[data-i]")].map((a) => [Number(a.dataset.i), a]),
	);

	// ── Hit-testing ──────────────────────────────────────────────────────
	// The comb's box is read once per hover or tap, and again after a scroll
	// or resize. Its rect includes the drift's transform, so the offset
	// applied when it was read is taken off: what is kept is the untransformed
	// origin and the scale (CSS px per unit), whatever CSS placed it at.
	let box: { left: number; top: number; k: number } | null = null;
	const forget = () => (box = null);
	window.addEventListener("scroll", forget, { signal, passive: true });
	window.addEventListener("resize", forget, { signal, passive: true });
	let ox = 0; // the drift's applied offset, in px
	let oy = 0;
	const measure = () => {
		if (box) return box;
		const r = layer.getBoundingClientRect();
		return (box = { left: r.left - ox, top: r.top - oy, k: r.width / VIEW_W });
	};

	/** A client point → the spiral index under it, or -1. */
	const hit = (clientX: number, clientY: number) => {
		const b = measure();
		const [q, r] = cellAt((clientX - b.left - ox) / b.k, (clientY - b.top - oy) / b.k);
		return index.get(`${q},${r}`) ?? -1;
	};

	// ── The label ────────────────────────────────────────────────────────
	let shown = -1;
	let asLink = false;
	let on: SVGAElement | null = null;
	const show = (i: number, link = false) => {
		if (replaying) return; // the entrance is playing: the card is inert
		// A day with no commit language (reviews only, or nothing) and no
		// link: the label stays at rest.
		if (i >= 0 && !links.has(i) && (data.days[i] ?? -1) < 0) i = -1;
		if (i === shown && link === asLink) return;
		shown = i;
		asLink = link;
		on?.classList.remove("is-on");
		on = null;
		for (const a of ["href", "target", "rel", "aria-label"]) label.removeAttribute(a);
		body.style.cursor = "";
		if (i < 0) {
			rest.hidden = false;
			day.hidden = true;
			hov.setAttribute("d", "");
			return;
		}
		rest.hidden = true;
		day.hidden = false;
		const a = links.get(i);
		if (a) {
			sw.className = "wx-gh-sw sw-none";
			day.dataset.pr = ""; // its icon (Github.astro)
			t1.textContent = a.dataset.repo ?? "";
			a.classList.add("is-on");
			on = a;
			body.style.cursor = "pointer";
			hov.setAttribute("d", "");
			if (link) {
				label.href = a.getAttribute("href") ?? "";
				label.target = "_blank";
				label.rel = "noopener";
				label.setAttribute("aria-label", a.getAttribute("aria-label") ?? "");
			}
			return;
		}
		delete day.dataset.pr;
		const k = data.days[i]!;
		sw.className = `wx-gh-sw sw-${data.swatch[k]}`;
		t1.textContent = data.langs[k] ?? "";
		const [x, y] = centre(...cells[i]!);
		hov.setAttribute("d", hexPath(x, y, R_DRAWN + 0.3));
	};

	// ── Pointer: hover on a mouse, tap-to-select on touch ────────────────
	let px: number | null = null; // the mouse, while it is over the body
	let py = 0;
	let selected = -1;
	let lastType = "mouse";
	body.addEventListener(
		"pointermove",
		(e) => {
			if (e.pointerType !== "mouse") return;
			px = e.clientX;
			py = e.clientY;
			// Not while the entrance plays: the card is still rising into place
			// (the reveal's translate), and the box hit() would read and keep is
			// not where it lands. The entrance's end re-hits from here.
			if (!replaying) show(hit(px, py));
		},
		{ signal, passive: true },
	);
	body.addEventListener(
		"pointerleave",
		(e) => {
			if (e.pointerType !== "mouse") return;
			px = null;
			forget();
			show(-1);
		},
		{ signal, passive: true },
	);
	document.addEventListener(
		"pointerdown",
		(e) => {
			lastType = e.pointerType;
			if (selected >= 0 && !widget.contains(e.target as Node)) {
				selected = -1;
				show(-1);
			}
		},
		{ signal, passive: true },
	);
	document.addEventListener("keydown", () => (lastType = "keyboard"), { signal, passive: true });
	body.addEventListener(
		"click",
		(e) => {
			if (replaying || lastType === "mouse" || lastType === "keyboard") return; // links just open
			const target = e.target as Element;
			if (target.closest("[data-gh-label]")) return; // the label's link: the second tap opens it
			forget();
			const i = hit(e.clientX, e.clientY);
			const a = target.closest("a[data-i]");
			if (a && selected === i) return; // a second tap on the selected day opens it too
			if (a) e.preventDefault(); // the first selects; the label becomes the link
			selected = i;
			show(i, true);
		},
		{ signal },
	);
	// The keyboard: a focused PR day shows its label.
	layer.addEventListener(
		"focusin",
		(e) => {
			const a = (e.target as Element).closest<SVGAElement>("a[data-i]");
			if (a) show(Number(a.dataset.i));
		},
		{ signal },
	);
	layer.addEventListener(
		"focusout",
		() => {
			if (px === null && selected < 0) show(-1);
		},
		{ signal },
	);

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
		ox = cx * MAX;
		oy = cy * MAX;
		layer.style.transform = ox || oy ? `translate3d(${ox.toFixed(2)}px,${oy.toFixed(2)}px,0)` : "";
		if (px !== null) show(hit(px, py)); // the comb moved under a still pointer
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
		replay(widget, layer, widget.querySelector("[data-gh-streak]"), data.replay, ctx, () => {
			replaying = false;
			// Whatever box was read before the card landed is stale: read it
			// afresh, and name the day under a pointer that waited.
			forget();
			if (px !== null) show(hit(px, py));
			sync();
		});
	signal.addEventListener("abort", () => {
		stop?.abort();
		clearTimeout(demote);
	});
	sync();
}
