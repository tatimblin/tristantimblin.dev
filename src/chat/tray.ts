// The open tray (ChatTrayLayout: the writing index, /chat/writing/, or a
// post, /chat/<slug>/): the ways it closes to its peek on the chat: the ×
// (a real link to /chat/), Esc, a tap on the scrim, and a drag down on the
// bar. A tray that came up over the chat closes back through history to it,
// so the chat comes back as left (page.ts); one loaded directly goes to
// /chat/ as a link. On a post, the bar's ← goes back to the index: Back
// when the post was picked from it, else the index as a link.
//
// Every one of them is a listener on the document, bound once (booted by
// /chat's own script as well as the tray's, so they're there before the
// tray first comes up) and acting on whatever tray is in the page when the
// event comes. Not bound per page on `astro:page-load`: that fires only
// once the arriving page's scripts have loaded, after the tray is already
// on screen, and an Esc or a tap in between would be lost.

import { onPage } from "@whois/design-system/lib/lifecycle";
import { backIsWriting, chatBehind, closeTray, isTray, watchSheetMoves } from "./sheet";

/** How far down the bar is dragged before it lets go and closes. */
const DRAG_CLOSE = 96;

const plainClick = (e: MouseEvent) => !e.defaultPrevented && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;

/** The open tray in the page, if this page is one. */
const openTray = () => (isTray(location.pathname) ? document.querySelector<HTMLElement>("[data-sheet]") : null);

export function bootTray() {
	const w = window as unknown as { __chatTray?: true };
	if (w.__chatTray) return;
	w.__chatTray = true;
	watchSheetMoves();

	// On arrival, the tray's content takes the keys, not the page under it.
	onPage(() => {
		openTray()?.querySelector<HTMLElement>("[data-sheet-scroll]")?.focus({ preventScroll: true });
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
			// Otherwise each link's own way: the router's move to /chat/, or on
			// to the index.
			if (at.closest("[data-sheet-close]") && chatBehind()) {
				e.preventDefault();
				closeTray();
			} else if (at.closest("[data-sheet-back]") && backIsWriting()) {
				e.preventDefault();
				history.back();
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
