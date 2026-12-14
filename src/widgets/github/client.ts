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

/** The card's parts, or null if any is missing. */
function parts(widget: HTMLElement) {
	const p = {
		body: widget.querySelector<HTMLElement>(".wx-gh-body"),
		layer: widget.querySelector<SVGSVGElement>("[data-gh-layer]"),
		hov: widget.querySelector<SVGPathElement>("[data-gh-hov]"),
		label: widget.querySelector<HTMLAnchorElement>("[data-gh-label]"),
		big: widget.querySelector<HTMLElement>("[data-gh-big]"),
		langEl: widget.querySelector<HTMLElement>("[data-gh-lang]"),
		sw: widget.querySelector<HTMLElement>("[data-gh-sw]"),
		live: widget.querySelector<HTMLElement>("[data-gh-live]"),
		json: widget.querySelector<HTMLScriptElement>("[data-gh-data]"),
	};
	return Object.values(p).every(Boolean) ? (p as { [K in keyof typeof p]: NonNullable<(typeof p)[K]> }) : null;
}
type Parts = NonNullable<ReturnType<typeof parts>>;
type Cells = Array<[number, number]>;
type Prs = Map<number, SVGAElement>;

/** What the label, the pointer, the keys and the drift share. */
interface State {
	/** The entrance is playing: the card is inert. */
	replaying: boolean;
	/** The label has the keyboard. */
	focused: boolean;
	/** The day a tap (touch or pen) selected, or REST. */
	selected: number;
	/** The mouse, while it is over the body. */
	px: number | null;
	py: number;
}

// ── A day's headline ─────────────────────────────────────────────────
function dayOf(data: ClientData, prs: Prs, i: number): Headline {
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
}

// ── The label ────────────────────────────────────────────────────────
function labeller(els: Parts, data: ClientData, cells: Cells, prs: Prs, state: State) {
	const { body, hov, label, big, langEl, sw } = els;
	let shown = REST; // the day named
	let on: SVGAElement | null = null; // a PR day's link, emphasised
	// What the label shows now (its markup's: the stars), and where it links.
	let look = `${label.dataset.kind}\n${big.textContent}\n${langEl.textContent}\n${sw.className}`;
	let linked = label.getAttribute("href") ?? "";
	const day = (i: number) => dayOf(data, prs, i);
	/** Names day i (REST: the stars). In the replay only the text changes
	 *  (`quiet`): its link and name are set once it has ended. */
	const show = (i: number, quiet = false) => {
		if (state.replaying && !quiet) return; // the entrance is playing: the card is inert
		if (i === shown && !quiet) return;
		shown = i;
		const d = day(i);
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
	return {
		get shown() {
			return shown;
		},
		/** Forgets the day named, so the next show writes it all (the replay's end). */
		reset: () => void (shown = NaN),
		day,
		show,
		rest: () => show(REST),
		/** Names the day under the mouse, with a pointer cursor where it links. */
		point: (i: number) => {
			show(i);
			body.style.cursor = i >= 0 && day(i).kind !== "stars" ? "pointer" : "";
		},
	};
}
type Label = ReturnType<typeof labeller>;

// ── Hit-testing ──────────────────────────────────────────────────────
// The comb's box is read once per hover or tap, and again after a scroll
// or resize. Its rect includes the drift's transform, so the offset
// applied when it was read is taken off: what is kept is the untransformed
// origin and the scale (CSS px per unit), whatever CSS placed it at.
function hitTester({ layer, body }: Parts, cells: Cells, signal: AbortSignal) {
	const index = new Map(cells.map(([q, r], i) => [`${q},${r}`, i]));
	let box: { left: number; top: number; k: number } | null = null;
	const forget = () => (box = null);
	window.addEventListener("scroll", forget, { signal, passive: true });
	window.addEventListener("resize", forget, { signal, passive: true });
	/** The drift's applied offset, in px (the drift writes it). */
	const offset = { x: 0, y: 0 };
	const measure = () => {
		if (box) return box;
		const r = layer.getBoundingClientRect();
		return (box = { left: r.left - offset.x, top: r.top - offset.y, k: r.width / VIEW_W });
	};
	return {
		offset,
		forget,
		/** A client point → the day under it (its spiral index), or REST. */
		hit: (clientX: number, clientY: number) => {
			const b = measure();
			const [q, r] = cellAt((clientX - b.left - offset.x) / b.k, (clientY - b.top - offset.y) / b.k);
			return index.get(`${q},${r}`) ?? REST;
		},
		/** Whether day i's centre lies inside the card's body: the keys step
		 *  only through the days the card shows. */
		inView: (i: number) => {
			const b = measure();
			const v = body.getBoundingClientRect();
			const [x, y] = centre(...cells[i]!);
			const cx = b.left + offset.x + x * b.k;
			const cy = b.top + offset.y + y * b.k;
			return cx > v.left && cx < v.right && cy > v.top && cy < v.bottom;
		},
	};
}
type Hits = ReturnType<typeof hitTester>;

// ── Pointer: hover on a mouse, tap-to-select on touch ────────────────
function bindPointer(widget: HTMLElement, { body }: Parts, state: State, label: Label, hits: Hits, signal: AbortSignal) {
	let lastType = "mouse";
	body.addEventListener(
		"pointermove",
		(e) => {
			// A mouse only, and not over a touch selection (WebKit sends a
			// mouse move to the last tap's point as the page scrolls).
			if (e.pointerType !== "mouse" || state.selected >= 0) return;
			state.px = e.clientX;
			state.py = e.clientY;
			if ((e.target as Element).closest("[data-gh-label]")) return; // over the label itself
			// Not while the entrance plays: the card is still rising into place
			// (the reveal's translate), and a box read now would be kept. Its end
			// hit-tests afresh from here.
			if (!state.replaying && !state.focused) label.point(hits.hit(state.px, state.py));
		},
		{ signal, passive: true },
	);
	body.addEventListener(
		"pointerleave",
		(e) => {
			if (e.pointerType !== "mouse") return;
			state.px = null;
			hits.forget();
			body.style.cursor = "";
			if (!state.replaying && !state.focused && state.selected < 0) label.rest();
		},
		{ signal, passive: true },
	);
	document.addEventListener(
		"pointerdown",
		(e) => {
			lastType = e.pointerType;
			if (state.selected >= 0 && !widget.contains(e.target as Node)) {
				state.selected = REST;
				label.rest();
			}
		},
		{ signal, passive: true },
	);
	document.addEventListener("keydown", () => (lastType = "keyboard"), { signal, passive: true });
	body.addEventListener(
		"click",
		(e) => {
			// A keyboard's click (Enter on a PR link) has no point: leave it to the link.
			if (state.replaying || e.detail === 0 || lastType === "keyboard") return;
			const t = e.target as Element;
			if (t.closest("[data-gh-label]")) return; // the label is its own link
			const pr = t.closest("a[data-i]");
			hits.forget();
			const i = hits.hit(e.clientX, e.clientY);
			if (i < 0) return;
			const d = label.day(i);
			const url = d.kind === "stars" ? "" : d.url; // a day without a project opens nothing
			if (lastType === "mouse") {
				// A day with a project opens it (a PR day is a link already).
				if (!pr && url) window.open(url, "_blank", "noopener");
				return;
			}
			// Touch or pen: the first tap selects (the label becomes the link);
			// a second tap on the same day opens it.
			if (i === state.selected) {
				if (!pr && url) window.open(url, "_blank", "noopener");
				return;
			}
			if (pr) e.preventDefault();
			state.selected = i;
			label.show(i);
		},
		{ signal },
	);
}

// ── The keyboard: the label steps through the days ───────────────────
function bindKeys(els: Parts, last: number, state: State, label: Label, hits: Hits, signal: AbortSignal) {
	const { label: anchor, layer, live } = els;
	anchor.setAttribute("aria-keyshortcuts", "ArrowLeft ArrowRight Escape");
	const step = (from: number, by: 1 | -1) => {
		for (let i = from + by; i >= 0 && i <= last; i += by) if (hits.inView(i)) return i;
		return by < 0 ? REST : from; // forward past today: the stars; back past the last: stay
	};
	anchor.addEventListener(
		"keydown",
		(e) => {
			if (state.replaying) return;
			const shown = label.shown;
			const to =
				e.key === "ArrowLeft" ? step(shown, 1) : e.key === "ArrowRight" ? (shown < 0 ? REST : step(shown, -1)) : e.key === "Escape" ? REST : null;
			if (to === null) return;
			e.preventDefault();
			if (to === shown) return;
			label.show(to);
			live.textContent = label.day(to).name;
		},
		{ signal },
	);
	anchor.tabIndex = 0;
	anchor.addEventListener("focus", () => (state.focused = true), { signal });
	anchor.addEventListener("blur", () => ((state.focused = false), state.selected < 0 && label.rest()), { signal });
	// A focused PR day (Tab) names it too.
	layer.addEventListener(
		"focusin",
		(e) => {
			const a = (e.target as Element).closest<SVGAElement>("a[data-i]");
			if (a) label.show(Number(a.dataset.i));
		},
		{ signal },
	);
	layer.addEventListener("focusout", () => !state.focused && state.selected < 0 && label.rest(), { signal });
}

// ── Drift ────────────────────────────────────────────────────────────
/** Eases the comb toward the pointer; `moved` runs each frame it moves.
 *  Returns `sync`, which starts or stops its listeners as they are wanted. */
function drift(widget: HTMLElement, layer: SVGSVGElement, ctx: WidgetContext, state: State, offset: Hits["offset"], moved: () => void) {
	const { signal, frame, activity } = ctx;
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
		offset.x = cx * MAX;
		offset.y = cy * MAX;
		layer.style.transform = offset.x || offset.y ? `translate3d(${offset.x.toFixed(2)}px,${offset.y.toFixed(2)}px,0)` : "";
		moved();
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
		const want = !signal.aborted && !state.replaying && activity.animate && fine.matches;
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
	signal.addEventListener("abort", () => {
		stop?.abort();
		clearTimeout(demote);
	});
	return sync;
}

export function mount(widget: HTMLElement, ctx: WidgetContext) {
	const els = parts(widget);
	if (!els) return;
	const { signal } = ctx;
	const data = JSON.parse(els.json.textContent ?? "{}") as ClientData;
	const cells = spiral(data.days.length);
	const prs: Prs = new Map([...els.layer.querySelectorAll<SVGAElement>("a[data-i]")].map((a) => [Number(a.dataset.i), a]));
	const state: State = { replaying: false, focused: false, selected: REST, px: null, py: 0 };

	const label = labeller(els, data, cells, prs, state);
	const hits = hitTester(els, cells, signal);
	bindPointer(widget, els, state, label, hits, signal);
	bindKeys(els, cells.length - 1, state, label, hits, signal);
	const sync = drift(widget, els.layer, ctx, state, hits.offset, () => {
		if (state.px !== null && !state.focused && state.selected < 0) label.point(hits.hit(state.px, state.py));
	});

	// ── The entrance (./replay.ts): a fortnight stepped forward to today, as
	// the page first shows the card. Hover and drift wait for it to end.
	state.replaying =
		!!data.replay &&
		replay(
			widget,
			els.layer,
			data.replay,
			ctx,
			(k) => label.show(k, true), // the label names each day on its beat
			() => {
				state.replaying = false;
				// The box read before the card landed is stale; a mouse already
				// resting on a day is named now, without waiting for a move.
				// Otherwise it settles on the stars, link and name and all.
				hits.forget();
				label.reset();
				if (state.px !== null) label.point(hits.hit(state.px, state.py));
				else label.rest();
				sync();
			},
		);
	sync();
}
