// The comb, live. Four jobs, all cheap:
//
//  1. THE LABEL. At rest it is the stars (linking to the owner's
//     repositories). Chosen, a day shows its headline (./shared.ts): its
//     PROJECT (the public repository with the most of its commits) in big
//     type over that repository's language, linking to it; an upstream PR
//     day's PR repository with the PR icon, linking to the PR; or, for a day
//     without a project (a private top repository, or no commits), the
//     stars again. The label is always a link.
//
//  2. ANY DAY: a mouse over a hex chooses its day (an outline that reads as
//     the hex shrinking a little; a pointer cursor where it links) and a
//     click opens its link; leaving the card goes back to the stars. On touch
//     (or a pen) the first tap on a day selects it and the label becomes its
//     link (≥24px, where a hex is ~12px), which a second tap, on either,
//     opens; a tap elsewhere goes back to the stars. The days are hit-tested
//     from the geometry that drew them (./shared.ts), through the drift's
//     current offset; the PR days are also real links.
//
//     The keyboard: the PR days are tab stops (links), and the LABEL is one
//     more: focused, ArrowLeft steps back a day (from the stars, to today)
//     and ArrowRight forward (from today, to the stars), through the days the
//     card shows; Escape returns to the stars; Enter opens the label's link.
//     Each day stepped to is said through a polite live region. So hundreds
//     of hexes are not hundreds of tab stops, and every project is still
//     one key away.
//
//  3. DRIFT. On a fine pointer that can hover, and unless motion is reduced,
//     the whole comb eases up to 6px toward the pointer: ONE layer, ONE
//     transform (a style write a frame while it moves, no layout or paint).
//     The label never moves. The listeners exist only while the card is
//     active (ctx.activity: on screen, tab visible, motion allowed); the ease
//     runs on the page's frame loop (ctx.frame) and unregisters once it
//     settles, so an idle card asks for no frames. The layer is promoted
//     (`is-hot`, will-change) on pointerenter and demoted a second after it
//     settles home.
//
//  4. THE ENTRANCE (./replay.ts): the first time the page shows the card,
//     the comb replays the last fortnight up to today, the label naming each
//     day on its beat (only its text: its link and name wait), then settling
//     on the stars. Everything above waits for it.
//
// No network, no persisted state.
import type { WidgetContext } from "@whois/design-system/lib/widgets";
import { addDays } from "@whois/domain/time";
import { replay } from "./replay";
import {
	cellAt,
	centre,
	type ClientData,
	type Headline,
	headline,
	hexPath,
	R_DRAWN,
	shortDate,
	spiral,
	VIEW_W,
} from "./shared";

/** The drift's reach, in CSS px. */
const MAX = 6;
/** Its ease: τ toward the pointer, and home. */
const TAU_IN = 90;
const TAU_HOME = 220;
/** The label's rest state: no day, the stars. */
const REST = -1;

export function mount(widget: HTMLElement, ctx: WidgetContext) {
	const { signal, frame, activity } = ctx;
	const body = widget.querySelector<HTMLElement>(".wx-gh-body");
	const layer = widget.querySelector<SVGSVGElement>("[data-gh-layer]");
	const hov = widget.querySelector<SVGPathElement>("[data-gh-hov]");
	const label = widget.querySelector<HTMLAnchorElement>("[data-gh-label]");
	const big = widget.querySelector<HTMLElement>("[data-gh-big]");
	const langEl = widget.querySelector<HTMLElement>("[data-gh-lang]");
	const sw = widget.querySelector<HTMLElement>("[data-gh-sw]");
	const live = widget.querySelector<HTMLElement>("[data-gh-live]");
	const json = widget.querySelector<HTMLScriptElement>("[data-gh-data]");
	if (!body || !layer || !hov || !label || !big || !langEl || !sw || !live || !json) return;

	const data = JSON.parse(json.textContent ?? "{}") as ClientData;
	const cells = spiral(data.days.length);
	const index = new Map(cells.map(([q, r], i) => [`${q},${r}`, i]));
	const prs = new Map([...layer.querySelectorAll<SVGAElement>("a[data-i]")].map((a) => [Number(a.dataset.i), a]));
	let replaying = false;

	// ── A day's headline ─────────────────────────────────────────────────
	const dayOf = (i: number): Headline => {
		if (i < 0) return headline({}, data);
		const pr = prs.get(i);
		const k = (data.days.charCodeAt(i) || 48) - 48;
		return headline(
			{
				pr: pr && {
					repo: pr.dataset.repo ?? "",
					url: pr.getAttribute("href") ?? "",
					name: pr.getAttribute("aria-label") ?? "",
				},
				repo: data.repos[k - 1] ?? null,
				when: i === 0 ? "Today" : shortDate(addDays(data.today, -i), data.today),
			},
			data,
		);
	};

	// ── The label ────────────────────────────────────────────────────────
	let focused = false; // the label has the keyboard
	let shown = REST; // the day named
	let on: SVGAElement | null = null; // a PR day's link, emphasised
	// What the label shows now (its markup's: the stars), and where it links.
	let look = `${label.dataset.kind}\n${big.textContent}\n${langEl.textContent}\n${sw.className}`;
	let linked = label.getAttribute("href") ?? "";
	/** Names day i (REST: the stars). In the replay only the text changes
	 *  (`quiet`): its link and name are set once it has ended. */
	const show = (i: number, quiet = false) => {
		if (replaying && !quiet) return; // the entrance is playing: the card is inert
		if (i === shown && !quiet) return;
		shown = i;
		const d = dayOf(i);
		// Text and kind only where they change: a run of days on one project
		// costs no layout.
		const next = `${d.kind}\n${d.big}\n${d.lang}\nwx-gh-sw ${d.sw}`;
		if (next !== look) {
			look = next;
			label.dataset.kind = d.kind;
			big.textContent = d.big;
			langEl.textContent = d.lang;
			sw.className = `wx-gh-sw ${d.sw}`;
		}
		if (quiet) return;
		label.setAttribute("aria-label", d.name);
		if (d.url !== linked) label.href = linked = d.url;
		// The day's hex: a PR day's shrinks itself; any other's gets the
		// overlay that reads as the same shrink (Github.astro .wx-gh-hov).
		on?.classList.remove("is-on");
		on = prs.get(i) ?? null;
		on?.classList.add("is-on");
		const cell = cells[i];
		const path = i >= 0 && !on && cell ? hexPath(...centre(...cell), R_DRAWN) : "";
		if (hov.getAttribute("d") !== path) hov.setAttribute("d", path);
	};
	const rest = () => show(REST);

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
	/** A client point → the day under it (its spiral index), or REST. */
	const hit = (clientX: number, clientY: number) => {
		const b = measure();
		const [q, r] = cellAt((clientX - b.left - ox) / b.k, (clientY - b.top - oy) / b.k);
		return index.get(`${q},${r}`) ?? REST;
	};
	/** Whether day i's centre lies inside the card's body: the keys step
	 *  only through the days the card shows. */
	const inView = (i: number) => {
		const b = measure();
		const v = body.getBoundingClientRect();
		const [x, y] = centre(...cells[i]!);
		const cx = b.left + ox + x * b.k;
		const cy = b.top + oy + y * b.k;
		return cx > v.left && cx < v.right && cy > v.top && cy < v.bottom;
	};

	// ── Pointer: hover on a mouse, tap-to-select on touch ────────────────
	let px: number | null = null; // the mouse, while it is over the body
	let py = 0;
	let selected = REST;
	let lastType = "mouse";
	const point = (i: number) => {
		show(i);
		body.style.cursor = i >= 0 && dayOf(i).kind !== "stars" ? "pointer" : "";
	};
	body.addEventListener(
		"pointermove",
		(e) => {
			// A mouse only, and not over a touch selection (WebKit sends a
			// mouse move to the last tap's point as the page scrolls).
			if (e.pointerType !== "mouse" || selected >= 0) return;
			px = e.clientX;
			py = e.clientY;
			if ((e.target as Element).closest("[data-gh-label]")) return; // over the label itself
			// Not while the entrance plays: the card is still rising into place
			// (the reveal's translate), and a box read now would be kept. Its end
			// hit-tests afresh from here.
			if (!replaying && !focused) point(hit(px, py));
		},
		{ signal, passive: true },
	);
	body.addEventListener(
		"pointerleave",
		(e) => {
			if (e.pointerType !== "mouse") return;
			px = null;
			forget();
			body.style.cursor = "";
			if (!replaying && !focused && selected < 0) rest();
		},
		{ signal, passive: true },
	);
	document.addEventListener(
		"pointerdown",
		(e) => {
			lastType = e.pointerType;
			if (selected >= 0 && !widget.contains(e.target as Node)) {
				selected = REST;
				rest();
			}
		},
		{ signal, passive: true },
	);
	document.addEventListener("keydown", () => (lastType = "keyboard"), { signal, passive: true });
	body.addEventListener(
		"click",
		(e) => {
			// A keyboard's click (Enter on a PR link) has no point: leave it to the link.
			if (replaying || e.detail === 0 || lastType === "keyboard") return;
			const t = e.target as Element;
			if (t.closest("[data-gh-label]")) return; // the label is its own link
			const pr = t.closest("a[data-i]");
			forget();
			const i = hit(e.clientX, e.clientY);
			if (i < 0) return;
			const d = dayOf(i);
			const url = d.kind === "stars" ? "" : d.url; // a day without a project opens nothing
			if (lastType === "mouse") {
				// A day with a project opens it (a PR day is a link already).
				if (!pr && url) window.open(url, "_blank", "noopener");
				return;
			}
			// Touch or pen: the first tap selects (the label becomes the link);
			// a second tap on the same day opens it.
			if (i === selected) {
				if (!pr && url) window.open(url, "_blank", "noopener");
				return;
			}
			if (pr) e.preventDefault();
			selected = i;
			show(i);
		},
		{ signal },
	);

	// ── The keyboard: the label steps through the days ───────────────────
	const last = cells.length - 1;
	label.setAttribute("aria-keyshortcuts", "ArrowLeft ArrowRight Escape");
	const step = (from: number, by: 1 | -1) => {
		for (let i = from + by; i >= 0 && i <= last; i += by) if (inView(i)) return i;
		return by < 0 ? REST : from; // forward past today: the stars; back past the last: stay
	};
	label.addEventListener(
		"keydown",
		(e) => {
			if (replaying) return;
			const to =
				e.key === "ArrowLeft" ? step(shown, 1) : e.key === "ArrowRight" ? (shown < 0 ? REST : step(shown, -1)) : e.key === "Escape" ? REST : null;
			if (to === null) return;
			e.preventDefault();
			if (to === shown) return;
			show(to);
			live.textContent = dayOf(to).name;
		},
		{ signal },
	);
	label.tabIndex = 0;
	label.addEventListener("focus", () => (focused = true), { signal });
	label.addEventListener("blur", () => ((focused = false), selected < 0 && rest()), { signal });
	// A focused PR day (Tab) names it too.
	layer.addEventListener(
		"focusin",
		(e) => {
			const a = (e.target as Element).closest<SVGAElement>("a[data-i]");
			if (a) show(Number(a.dataset.i));
		},
		{ signal },
	);
	layer.addEventListener("focusout", () => !focused && selected < 0 && rest(), { signal });

	// ── Drift ────────────────────────────────────────────────────────────
	const fine = matchMedia("(hover: hover) and (pointer: fine)");
	let cx = 0; // eased position, in [-1, 1]²
	let cy = 0;
	let tx = 0; // target
	let ty = 0;
	let tau = TAU_IN;
	let queued = false;
	let demote = 0;
	const ease = (_time: number, delta: number) => {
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
		if (px !== null && !focused && selected < 0) point(hit(px, py)); // the comb moved under a still pointer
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
			frame(ease);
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
		replay(
			widget,
			layer,
			data.replay,
			ctx,
			(k) => show(k, true), // the label names each day on its beat
			() => {
				replaying = false;
				// The box read before the card landed is stale; a mouse already
				// resting on a day is named now, without waiting for a move.
				// Otherwise it settles on the stars, link and name and all.
				forget();
				shown = NaN;
				if (px !== null) point(hit(px, py));
				else rest();
				sync();
			},
		);
	signal.addEventListener("abort", () => {
		stop?.abort();
		clearTimeout(demote);
	});
	sync();
}
