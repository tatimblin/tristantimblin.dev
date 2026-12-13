// The open tray (ChatTrayLayout: the writing index, /chat/writing/, or a
// post, /chat/<slug>/), on every arrival: its content takes the keys, and
// the ways it closes to its peek on the chat: the × (a real link to
// /chat/), Esc, a tap on the scrim, and a drag down on the bar. A tray that
// came up over the chat closes back through history to it, so the chat
// comes back as left (page.ts); one loaded directly goes to /chat/ as a
// link. On a post, the bar's ← goes back to the index: Back when the post
// was picked from it, else the index as a link.

import { onPage } from "@whois/design-system/lib/lifecycle";
import { backIsWriting, chatBehind, closeTray, watchSheetMoves } from "./sheet";

/** How far down the bar is dragged before it lets go and closes. */
const DRAG_CLOSE = 96;

const plainClick = (e: MouseEvent) => !e.defaultPrevented && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;

export function bootTray() {
	const w = window as unknown as { __chatTray?: true };
	if (w.__chatTray) return;
	w.__chatTray = true;
	watchSheetMoves();

	onPage(() => {
		const sheet = document.querySelector<HTMLElement>("[data-sheet]");
		if (!sheet) return;
		// The keys scroll the tray's content, not the page under it.
		sheet.querySelector<HTMLElement>("[data-sheet-scroll]")?.focus({ preventScroll: true });

		const ctl = new AbortController();
		const { signal } = ctl;
		sheet.querySelector<HTMLAnchorElement>("[data-sheet-close]")?.addEventListener(
			"click",
			(e) => {
				if (!plainClick(e) || !chatBehind()) return; // the link's own way: the router's move to /chat/
				e.preventDefault();
				closeTray();
			},
			{ signal },
		);
		sheet.querySelector<HTMLAnchorElement>("[data-sheet-back]")?.addEventListener(
			"click",
			(e) => {
				if (!plainClick(e) || !backIsWriting()) return; // the link's own way: on to the index
				e.preventDefault();
				history.back();
			},
			{ signal },
		);
		document.querySelector("[data-sheet-scrim]")?.addEventListener("click", () => closeTray(), { signal });
		document.addEventListener("keydown", (e) => e.key === "Escape" && !e.defaultPrevented && closeTray(), { signal });

		// The bar: the tray follows the pointer down, and past DRAG_CLOSE
		// closes; short of it, springs back. Not under reduced motion's still
		// tray, where the bar is only its buttons.
		const bar = sheet.querySelector<HTMLElement>("[data-sheet-bar]");
		const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
		let from: number | null = null;
		bar?.addEventListener(
			"pointerdown",
			(e) => {
				if ((e.target as Element).closest("a, button")) return;
				from = e.clientY;
				bar.setPointerCapture(e.pointerId);
			},
			{ signal },
		);
		bar?.addEventListener(
			"pointermove",
			(e) => {
				if (from === null || still) return;
				sheet.style.translate = `0 ${Math.max(0, e.clientY - from)}px`;
			},
			{ signal },
		);
		const release = (e: PointerEvent) => {
			if (from === null) return;
			const dy = e.clientY - from;
			from = null;
			if (dy > DRAG_CLOSE) return closeTray();
			sheet.style.translate = "";
		};
		bar?.addEventListener("pointerup", release, { signal });
		bar?.addEventListener("pointercancel", release, { signal });
		return () => ctl.abort();
	});
}
