// A post read in the tray over the chat (/chat/<slug>/, ChatArticleLayout),
// on every arrival: the line it was opened at (`?q=`) found in its section
// (the URL's #hash), else anywhere in the post, wrapped in <mark>s and
// scrolled to the tray's upper third. The tray's own ways (closing, the
// index's ←): tray.ts.

import { onPage } from "@whois/design-system/lib/lifecycle";
import { locateAll, markRange, segmentsOf } from "./find-text";
import { bootTray } from "./tray";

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
	bootTray();

	onPage(() => {
		const sheet = document.querySelector<HTMLElement>("[data-sheet]");
		if (!sheet?.querySelector(".post__prose")) return;
		const scroller = sheet.querySelector<HTMLElement>("[data-sheet-scroll]");
		const params = new URLSearchParams(location.search);
		highlight(scroller, params.get("q"), decodeURIComponent(location.hash.slice(1)));
	});
}
