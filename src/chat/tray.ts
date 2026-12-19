// The open tray (a /txt page dressed as the sheet over the chat, sheet.ts):
// on every arrival at a post, the line it was opened at (`?q=`) found in its
// section (the URL's #hash), else anywhere in the post, wrapped in <mark>s
// and scrolled to the tray's upper third; and the ways it closes to the
// chat: the × (a real link to the chat, /), Esc, a tap on the scrim, and a
// drag down on the bar. A tray that came up over the chat closes back
// through history to it, so the chat comes back as left (page.ts).
//
// Every one of them is a listener on the document, bound once by the
// chat's own script, so they're there before the tray first comes up, and
// acting on whatever tray is in the page when the event comes. The ways
// closed aren't bound per page on `astro:page-load`: that fires only once
// the arriving page's scripts have loaded, after the tray is already on
// screen, and an Esc or a tap in between would be lost.

import { onPage } from "@whois/design-system/lib/lifecycle";
import { locateAll, markRange, segmentsOf } from "./find-text";
import { chatBehind, closeTray, isTray, watchSheetMoves } from "./sheet";

/** How far down the bar is dragged before it lets go and closes. */
const DRAG_CLOSE = 96;

const plainClick = (e: MouseEvent) => !e.defaultPrevented && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;

/** The open tray in the page, if this page is one. */
const openTray = () => (isTray(location.pathname) ? document.querySelector<HTMLElement>("[data-sheet]") : null);

/** Finds the line and marks it; says how on <html> (for tests and a
 *  look in devtools): `found`, `section` when only its section was, or
 *  `missing`. */
function highlight(scroller: HTMLElement, text: string | null, anchor: string) {
	const html = document.documentElement;
	const heading = anchor ? document.getElementById(anchor) : null;
	const section = heading?.closest("section") ?? null;
	const prose = scroller.querySelector<HTMLElement>(".post__prose");
	if (text) {
		for (const root of [section, prose]) {
			if (!root) continue;
			const { segments, nodes } = segmentsOf(root);
			const found = locateAll(segments, text);
			if (!found.length) continue;
			// Last first: wrapping splits a text node, and keeps its start in
			// the node, so the places before stay true.
			const marks = [...found].reverse().map((at) => markRange(nodes, at)).reverse().flat();
			if (!marks.length) continue;
			html.dataset.sheetFound = "found";
			place(scroller, marks[0]!);
			return;
		}
	}
	html.dataset.sheetFound = heading ? "section" : "missing";
	if (heading) place(scroller, heading, 0);
}

/** Scrolls the sheet so `el` sits `at` of the way down it. */
function place(scroller: HTMLElement, el: HTMLElement, at = 1 / 3) {
	const box = el.getBoundingClientRect();
	const frame = scroller.getBoundingClientRect();
	scroller.scrollTo({ top: scroller.scrollTop + box.top - frame.top - frame.height * at, behavior: "instant" });
}

export function bootTray() {
	const w = window as unknown as { __chatTray?: true };
	if (w.__chatTray) return;
	w.__chatTray = true;
	watchSheetMoves();

	// On arrival, the tray's content takes the keys, not the page under it,
	// and a post's line is found.
	onPage(() => {
		const scroller = openTray()?.querySelector<HTMLElement>("[data-sheet-scroll]");
		if (!scroller) return;
		scroller.focus({ preventScroll: true });
		if (!scroller.querySelector(".post__prose")) return;
		const params = new URLSearchParams(location.search);
		highlight(scroller, params.get("q"), decodeURIComponent(location.hash.slice(1)));
	});

	document.addEventListener("keydown", (e) => {
		if (e.key === "Escape" && !e.defaultPrevented && openTray()) closeTray();
	});

	// In the capture phase: ahead of the ClientRouter's own listener on the
	// document, which would otherwise take the link's click first.
	document.addEventListener(
		"click",
		(e) => {
			const at = e.target instanceof Element ? e.target : null;
			if (!at || !openTray()) return;
			if (at.closest("[data-sheet-scrim]")) return closeTray();
			if (!plainClick(e)) return;
			// Otherwise the link's own way: the router's move to the chat, /.
			if (at.closest("[data-sheet-close]") && chatBehind()) {
				e.preventDefault();
				closeTray();
			}
		},
		{ capture: true },
	);

	// The bar: the tray follows the pointer down, and past DRAG_CLOSE
	// closes; short of it, springs back. Not under reduced motion's still
	// tray, where the bar is only its buttons.
	let drag: { sheet: HTMLElement; from: number } | null = null;
	document.addEventListener("pointerdown", (e) => {
		const at = e.target instanceof Element ? e.target : null;
		const bar = at?.closest<HTMLElement>("[data-sheet-bar]");
		const sheet = openTray();
		if (!bar || !sheet || at!.closest("a, button")) return;
		drag = { sheet, from: e.clientY };
		bar.setPointerCapture(e.pointerId);
	});
	document.addEventListener("pointermove", (e) => {
		if (!drag || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
		drag.sheet.style.translate = `0 ${Math.max(0, e.clientY - drag.from)}px`;
	});
	const release = (e: PointerEvent) => {
		if (!drag) return;
		const { sheet, from } = drag;
		drag = null;
		if (e.clientY - from > DRAG_CLOSE && sheet.isConnected) return closeTray();
		sheet.style.translate = "";
	};
	document.addEventListener("pointerup", release);
	document.addEventListener("pointercancel", release);
}
