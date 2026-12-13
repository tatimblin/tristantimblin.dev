// A post read as a sheet over the chat (/chat/<slug>/, ChatArticleLayout),
// on every arrival: the line it was opened at (`?q=`) found in its section
// (the URL's #hash), else anywhere in the post, wrapped in <mark>s and
// scrolled to the sheet's upper third; and the ways back to the chat: the ×
// (a real link to /chat/), Esc, and a drag down on the bar. Back from a
// sheet that came up over the chat is history.back(), so the chat comes
// back as left (page.ts); a sheet loaded directly goes to /chat/ as a link.

import { onPage } from "@whois/design-system/lib/lifecycle";
import { locateAll, markRange, segmentsOf } from "./find-text";
import { backIsChat, followLink, watchSheetMoves } from "./sheet";

/** How far down the bar is dragged before it lets go and goes back. */
const DRAG_CLOSE = 96;

/** Finds the line and marks it; says how on <html> (for tests and a
 *  look in devtools): `found`, `section` when only its section was, or
 *  `missing`. */
function highlight(scroller: HTMLElement | null, text: string | null, anchor: string) {
	const html = document.documentElement;
	const heading = anchor ? document.getElementById(anchor) : null;
	const section = heading?.closest("section") ?? null;
	const prose = document.querySelector<HTMLElement>(".post__prose");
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
function place(scroller: HTMLElement | null, el: HTMLElement, at = 1 / 3) {
	if (!scroller) return el.scrollIntoView({ block: "center", behavior: "instant" });
	const box = el.getBoundingClientRect();
	const frame = scroller.getBoundingClientRect();
	scroller.scrollTo({ top: scroller.scrollTop + box.top - frame.top - frame.height * at, behavior: "instant" });
}

export function boot() {
	const w = window as unknown as { __chatArticle?: true };
	if (w.__chatArticle) return;
	w.__chatArticle = true;
	watchSheetMoves();

	onPage(() => {
		const sheet = document.querySelector<HTMLElement>("[data-sheet]");
		if (!sheet) return;
		const scroller = sheet.querySelector<HTMLElement>("[data-sheet-scroll]");
		const params = new URLSearchParams(location.search);
		highlight(scroller, params.get("q"), decodeURIComponent(location.hash.slice(1)));
		// The keys scroll the post, not the page under it.
		scroller?.focus({ preventScroll: true });

		const ctl = new AbortController();
		const { signal } = ctl;
		const close = sheet.querySelector<HTMLAnchorElement>("[data-sheet-close]");
		const back = () => {
			if (backIsChat()) history.back();
			else followLink("/chat/");
		};
		close?.addEventListener(
			"click",
			(e) => {
				if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
				if (!backIsChat()) return; // the link's own way: the router's move to /chat/
				e.preventDefault();
				history.back();
			},
			{ signal },
		);
		document.addEventListener("keydown", (e) => e.key === "Escape" && !e.defaultPrevented && back(), { signal });

		// The bar: the sheet follows the pointer down, and past DRAG_CLOSE goes
		// back; short of it, springs back. Not under reduced motion's still
		// sheet, where the bar is only the ×.
		const bar = sheet.querySelector<HTMLElement>("[data-sheet-bar]");
		const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
		let from: number | null = null;
		bar?.addEventListener(
			"pointerdown",
			(e) => {
				if ((e.target as Element).closest("[data-sheet-close]")) return;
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
			if (dy > DRAG_CLOSE) return back();
			sheet.style.translate = "";
		};
		bar?.addEventListener("pointerup", release, { signal });
		bar?.addEventListener("pointercancel", release, { signal });
		return () => ctl.abort();
	});
}
