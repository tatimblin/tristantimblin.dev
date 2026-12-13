// The /chat page's life across the site's ClientRouter: the chat starts on
// every arrival at /chat (Back and Forward too) and is torn down before the
// page is swapped away, EXCEPT when it's left for a post read from a quote
// card (sheet.ts). Then the chat is kept as it is: its whole <main>, live
// (the transcript as drawn, the follow-up chips, the prompt line and what's
// typed in it, the client running behind them, the signed state), with
// where it was scrolled to and what had focus. On the next arrival at /chat
// (Back, the sheet's ×) that same <main> is put in place of the fresh one
// before the swap, so the chat comes back exactly as it was left; the
// client never restarts.
//
// A reply still streaming when a card is clicked is left to finish in the
// kept <main>: its request isn't aborted, its words land in the transcript
// while the post is read, and its signed state is saved as it would have
// been. Blocking the move until it's done would make the card dead for
// seconds; aborting would lose the answer.

import { start, type ChatElements } from "./client";
import { arrivesAsSheet, isChat, watchSheetMoves, type SwapEvent } from "./sheet";

interface Kept {
	main: HTMLElement;
	scrollTop: number;
	focus: HTMLElement | null;
}

let running: Promise<() => void> | undefined;
let kept: Kept | null = null;
/** The chat being put back by this swap: its scroll and focus to restore. */
let restoring: Kept | null = null;

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T | null;

function elements(): ChatElements | null {
	const scroller = byId("chat-scroll");
	const log = byId("chat-log");
	const form = byId<HTMLFormElement>("chat-form");
	const input = byId<HTMLInputElement>("chat-q");
	const suggestBar = byId("chat-suggest");
	const status = byId("chat-status");
	return scroller && log && form && input && suggestBar && status ? { scroller, log, form, input, suggestBar, status } : null;
}

/** Once per document: the listeners outlive every swap. */
export function boot() {
	const w = window as unknown as { __chatPage?: true };
	if (w.__chatPage) return;
	w.__chatPage = true;
	watchSheetMoves();

	document.addEventListener("astro:page-load", () => {
		if (!isChat(location.pathname)) return;
		const back = restoring;
		restoring = null;
		if (back) {
			const scroller = byId("chat-scroll");
			if (scroller) scroller.scrollTop = back.scrollTop;
			if (back.focus?.isConnected) back.focus.focus({ preventScroll: true });
			return;
		}
		const els = elements();
		if (els && !running) running = start(els);
	});

	document.addEventListener("astro:before-swap", (e) => {
		const ev = e as SwapEvent;
		const here = document.querySelector<HTMLElement>(".chat-page");
		if (here && running) {
			// Off to a post as a sheet (a card's move, or Forward to one): keep
			// the chat as it is.
			if (arrivesAsSheet(ev)) {
				kept = { main: here, scrollTop: byId("chat-scroll")?.scrollTop ?? 0, focus: document.activeElement as HTMLElement | null };
				return;
			}
			const stop = running;
			running = undefined;
			kept = null;
			void stop.then((s) => s());
			return;
		}
		// Back to the chat that was kept: it replaces the fresh one.
		const fresh = ev.newDocument.querySelector<HTMLElement>(".chat-page");
		if (kept && fresh && isChat(ev.to.pathname)) {
			fresh.replaceWith(kept.main);
			restoring = kept;
			kept = null;
		}
	});

	// The scroll goes back as soon as the kept chat is in, before the view
	// transition's snapshot of it.
	document.addEventListener("astro:after-swap", () => {
		const scroller = restoring && byId("chat-scroll");
		if (scroller && restoring) scroller.scrollTop = restoring.scrollTop;
	});
}
