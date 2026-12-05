// The comb, live. Four jobs, all cheap:
//
//  1. THE LABEL names a day: its PROJECT (the public repository with the
//     most of its commits) in big type with that repository's language
//     under it, or, for a day with none (a private top repository, or no
//     commits), the owner's stars; an upstream PR day names the PR's
//     repository with the PR icon. At rest it names today. A day with a
//     project or a PR is a link (the label becomes it).
//
//  2. ANY DAY: a mouse over a hex names its day (the hex shrinks a little;
//     a pointer cursor where it links) and a click opens its link; leaving
//     the card goes back to today. On touch the first tap on a day selects
//     it and the label becomes its link (≥24px, where a hex is ~12px),
//     which a second tap, on either, opens; a tap elsewhere goes back to
//     today. The days are hit-tested from the geometry that drew them
//     (./shared.ts), through the drift's current offset; the PR days are
//     also real links, with their own pointer events.
//
//     The keyboard: the PR days are tab stops (links), and the LABEL is one
//     more: focused, ArrowLeft / ArrowRight step its day back / forward
//     through the days the card draws, Home (or Escape) returns to today,
//     and Enter opens the day's link. So hundreds of hexes are not hundreds
//     of tab stops, and every project is still one key away.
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
//     day as the centre reaches it. Everything above waits for it.
//
// No network, no persisted state.
import type { WidgetContext } from "@whois/design-system/lib/widgets";
import { replay } from "./replay";
import { cellAt, centre, type ClientData, daysBefore, hexPath, R_DRAWN, shortDate, spiral, VIEW_W } from "./shared";

/** The drift's reach, in CSS px. */
const MAX = 6;
/** Its ease: τ toward the pointer, and home. */
const TAU_IN = 90;
const TAU_HOME = 220;

/** What the label shows for a day. */
interface Day {
	kind: "repo" | "pr" | "stars";
	big: string;
	lang: string;
	sw: string;
	url: string;
	/** Its accessible name. */
	name: string;
}

export function mount(widget: HTMLElement, ctx: WidgetContext) {
	const { signal, frame, activity } = ctx;
	const body = widget.querySelector<HTMLElement>(".wx-gh-body");
	const layer = widget.querySelector<SVGSVGElement>("[data-gh-layer]");
	const hov = widget.querySelector<SVGPathElement>("[data-gh-hov]");
	const label = widget.querySelector<HTMLAnchorElement>("[data-gh-label]");
	const big = widget.querySelector<HTMLElement>("[data-gh-big]");
	const langEl = widget.querySelector<HTMLElement>("[data-gh-lang]");
	const sw = widget.querySelector<HTMLElement>("[data-gh-sw]");
	const json = widget.querySelector<HTMLScriptElement>("[data-gh-data]");
	if (!body || !layer || !hov || !label || !big || !langEl || !sw || !json) return;

	const data = JSON.parse(json.textContent ?? "{}") as ClientData;
	const stars = label.dataset.stars ?? "";
	const cells = spiral(data.days.length);
	const index = new Map(cells.map(([q, r], i) => [`${q},${r}`, i]));
	const prs = new Map([...layer.querySelectorAll<SVGAElement>("a[data-i]")].map((a) => [Number(a.dataset.i), a]));
	let replaying = false;

	// ── A day's headline ─────────────────────────────────────────────────
	const dayOf = (i: number): Day => {
		const when = i === 0 ? "Today" : shortDate(daysBefore(data.today, i), data.today);
		const pr = prs.get(i);
		if (pr)
			return {
				kind: "pr",
				big: pr.dataset.repo ?? "",
				lang: "",
				sw: "",
				url: pr.getAttribute("href") ?? "",
				name: pr.getAttribute("aria-label") ?? "",
			};
		const k = (data.days.charCodeAt(i) || 48) - 48;
		const repo = k > 0 ? data.repos[k - 1] : undefined;
		if (!repo) return { kind: "stars", big: "", lang: "", sw: "", url: "", name: `${when}: no public project. ${stars} stars` };
		const [full, url, lang, swatch, short] = repo;
		return { kind: "repo", big: short, lang, sw: swatch, url, name: `${when}: ${full}${lang ? `, ${lang}` : ""}, on GitHub` };
	};

	// ── The label ────────────────────────────────────────────────────────
	let focused = false; // the label has the keyboard
	let shown = -1; // the day named (0 = today)
	let on: SVGAElement | null = null; // a PR day's link, emphasised
	// What the label's text shows now: today's, from its markup.
	let linked: string | null = null; // its link now (null: not yet set)
	let drawn = `${label.dataset.kind}\n${big.textContent}\n${langEl.textContent}\n${sw.className.replace("wx-gh-sw", "").trim()}`;
	const show = (i: number, force = false) => {
		if (replaying && !force) return; // the entrance is playing: the card is inert
		if (i === shown) return;
		shown = i;
		const d = dayOf(i);
		// Text and kind only where they change: a run of days on one project
		// (the replay steps through many) costs no layout.
		const look = `${d.kind}\n${d.big}\n${d.lang}\n${d.sw}`;
		if (look !== drawn) {
			drawn = look;
			label.dataset.kind = d.kind;
			big.textContent = d.big;
			langEl.textContent = d.lang;
			sw.className = `wx-gh-sw ${d.sw}`;
		}
		if (!replaying) label.setAttribute("aria-label", d.name);
		if (d.url !== linked) {
			linked = d.url;
			if (d.url) {
				label.href = d.url;
				label.target = "_blank";
				label.rel = "noopener";
				label.removeAttribute("role");
				label.removeAttribute("aria-disabled");
			} else {
				for (const k of ["href", "target", "rel"]) label.removeAttribute(k);
				label.setAttribute("role", "link");
				label.setAttribute("aria-disabled", "true");
			}
		}
		// The day's hex: a PR day's shrinks itself; any other's gets the
		// overlay that reads as the same shrink (Github.astro .wx-gh-hov).
		on?.classList.remove("is-on");
		on = prs.get(i) ?? null;
		on?.classList.add("is-on");
		// Today at rest is not outlined; any day pointed at, selected or
		// stepped to with the keys is. The replay outlines nothing (its canvas
		// is the picture then).
		const cell = cells[i];
		const outline = (i > 0 || focused) && !on && !replaying && cell;
		const path = outline ? hexPath(...centre(...cell), R_DRAWN) : "";
		if (hov.getAttribute("d") !== path) hov.setAttribute("d", path);
	};
	const rest = () => show(0);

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
	/** A client point → the day under it (its spiral index), or -1. */
	const hit = (clientX: number, clientY: number) => {
		const b = measure();
		const [q, r] = cellAt((clientX - b.left - ox) / b.k, (clientY - b.top - oy) / b.k);
		return index.get(`${q},${r}`) ?? -1;
	};

	// ── Pointer: hover on a mouse, tap-to-select on touch ────────────────
	let px: number | null = null; // the mouse, while it is over the body
	let py = 0;
	let selected = -1;
	let lastType = "mouse";
	const point = (i: number) => {
		show(i < 0 ? 0 : i);
		body.style.cursor = i >= 0 && dayOf(i).url ? "pointer" : "";
	};
	body.addEventListener(
		"pointermove",
		(e) => {
			if (e.pointerType !== "mouse") return;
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
				selected = -1;
				rest();
			}
		},
		{ signal, passive: true },
	);
	document.addEventListener("keydown", () => (lastType = "keyboard"), { signal, passive: true });
	body.addEventListener(
		"click",
		(e) => {
			if (replaying) return;
			const t = e.target as Element;
			if (t.closest("[data-gh-label]")) return; // the label is its own link
			const pr = t.closest("a[data-i]");
			forget();
			const i = hit(e.clientX, e.clientY);
			if (i < 0) return;
			const url = dayOf(i).url;
			if (lastType === "mouse") {
				// A day with a project opens it (a PR day is a link already).
				if (!pr && url) window.open(url, "_blank", "noopener");
				return;
			}
			// Touch: the first tap selects (the label becomes the link); a
			// second tap on the same day opens it.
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
	label.tabIndex = 0;
	label.setAttribute("aria-keyshortcuts", "ArrowLeft ArrowRight Home Escape");
	label.addEventListener(
		"keydown",
		(e) => {
			const now = shown < 0 ? 0 : shown;
			const to =
				e.key === "ArrowLeft"
					? Math.min(last, now + 1)
					: e.key === "ArrowRight"
						? Math.max(0, now - 1)
						: e.key === "Home" || e.key === "Escape"
							? 0
							: null;
			if (to === null || replaying) return;
			e.preventDefault();
			show(to);
		},
		{ signal },
	);
	label.addEventListener("focus", () => ((focused = true), (shown = -1), show(Math.max(0, selected))), { signal });
	label.addEventListener("blur", () => ((focused = false), rest()), { signal });
	// A focused PR day (Tab) names it too.
	layer.addEventListener("focusin", (e) => {
		const a = (e.target as Element).closest<SVGAElement>("a[data-i]");
		if (a) show(Number(a.dataset.i));
	}, { signal });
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
		replay(
			widget,
			layer,
			data.replay,
			ctx,
			(k) => show(k, true), // the label names each day as the centre reaches it
			() => {
				replaying = false;
				// The box read before the card landed is stale; a mouse already
				// resting on a day is named now, without waiting for a move.
				forget();
				shown = -1;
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
