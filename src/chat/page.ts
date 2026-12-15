// The /chat page's life across the site's ClientRouter: the chat starts on
// every arrival at /chat (Back and Forward too) and is torn down before the
// page is swapped away, EXCEPT when it's left for the writing tray opened
// over it: the index, /chat/writing/, from the tray's peek, or a post,
// /chat/<slug>/, from a quote card (sheet.ts, tray.ts). Then the chat is
// kept as it is: its whole <main>, live (the transcript as drawn,
// the follow-up chips, the prompt line and what's typed in it, the client
// running behind them, the signed state), with where it was scrolled to and
// what had focus. While the tray is open that <main> is carried into each
// of its pages, behind it (`[data-sheet-backdrop]`, inert, dimmed), so the
// chat stays in sight over the tray's top. On the next arrival at /chat
// (Back, the tray's ×) the same <main> is put in place of the fresh one
// before the swap, so the chat comes back exactly as it was left; the
// client never restarts.
//
// A reply still streaming when a card is clicked is left to finish in the
// kept <main>: its request isn't aborted, its words land in the transcript
// while the post is read, and its signed state is saved as it would have
// been. Blocking the move until it's done would make the card dead for
// seconds; aborting would lose the answer.

import { start, type ChatElements } from "./client";
import { onPage } from "@whois/design-system/lib/lifecycle";
import { bootTray } from "./tray";
import { WRITING, followLink, isChat, isTray, sheetMove, watchSheetMoves, type SwapEvent } from "./sheet";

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
	const opening = byId("chat-opening");
	const art = document.querySelector<HTMLElement>("[data-chat-art]");
	const lastLogin = document.querySelector<HTMLElement>("[data-last-login]");
	const emojiRow = byId("chat-emoji");
	const nudge = document.querySelector<HTMLElement>("[data-chat-nudge]");
	return scroller && log && form && input && suggestBar && status && opening
		? { scroller, log, form, input, suggestBar, status, opening, art, lastLogin, emojiRow, nudge }
		: null;
}

/** Once per document: the listeners outlive every swap. */
export function boot() {
	const w = window as unknown as { __chatPage?: true };
	if (w.__chatPage) return;
	w.__chatPage = true;
	watchSheetMoves();
	// The open tray's ways closed, bound now, before it first comes up.
	bootTray();
	onPage(dragPeek);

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
		if (here && running && isChat(ev.from.pathname)) {
			// Off to the tray (its peek, a card's link, or Forward to one): keep
			// the chat as it is. Anywhere else: the chat ends.
			if (sheetMove(ev.from, ev.to) === "up") {
				kept = { main: here, scrollTop: byId("chat-scroll")?.scrollTop ?? 0, focus: document.activeElement as HTMLElement | null };
			} else {
				const stop = running;
				running = undefined;
				kept = null;
				void stop.then((s) => s());
				return;
			}
		}
		if (!kept) return;
		// Where the kept chat was last seen scrolled (behind the tray, a reply
		// may have moved it).
		if (kept.main.isConnected) kept.scrollTop = byId("chat-scroll")?.scrollTop ?? kept.scrollTop;
		if (isTray(ev.to.pathname)) {
			// The tray's open: the chat behind it.
			ev.newDocument.querySelector("[data-sheet-backdrop]")?.append(kept.main);
			restoring = kept;
		} else if (isChat(ev.to.pathname)) {
			// Back to the chat that was kept: it replaces the fresh one.
			const fresh = ev.newDocument.querySelector<HTMLElement>(".chat-page");
			if (!fresh) return;
			fresh.replaceWith(kept.main);
			restoring = kept;
			kept = null;
		}
	});

	// The scroll goes back as soon as the kept chat is in (a moved node
	// forgets it), before the view transition's snapshot of it.
	document.addEventListener("astro:after-swap", () => {
		const scroller = restoring && byId("chat-scroll");
		if (scroller && restoring) scroller.scrollTop = restoring.scrollTop;
		if (!isChat(location.pathname)) restoring = null;
	});
}

/** How far up the peek is dragged before it opens the tray, and how far
 *  a press moves before it's a drag, not a tap. */
const DRAG_OPEN = 24;
const DRAG_SLOP = 6;

/** The peek follows a drag up (touch-action: none, so it isn't a scroll)
 *  and, let go past DRAG_OPEN, opens the tray; the click a release may
 *  still fire after a drag is dropped, so it never opens twice. A tap (or
 *  Enter) is the link's own click. Under reduced motion it doesn't follow,
 *  but still opens. */
function dragPeek() {
	const peek = document.querySelector<HTMLAnchorElement>("[data-tray-peek]");
	if (!peek) return;
	const ctl = new AbortController();
	const { signal } = ctl;
	const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
	let from: number | null = null;
	let dragged = false;
	peek.addEventListener(
		"pointerdown",
		(e) => {
			if (e.button !== 0) return;
			from = e.clientY;
			dragged = false;
			peek.setPointerCapture(e.pointerId);
		},
		{ signal },
	);
	peek.addEventListener(
		"pointermove",
		(e) => {
			if (from === null) return;
			const dy = e.clientY - from;
			if (Math.abs(dy) > DRAG_SLOP) dragged = true;
			if (!still) peek.style.translate = `0 ${Math.min(0, dy)}px`;
		},
		{ signal },
	);
	const release = (e: PointerEvent) => {
		if (from === null) return;
		const dy = e.clientY - from;
		from = null;
		if (e.type === "pointerup" && dy < -DRAG_OPEN) return followLink(WRITING);
		peek.style.translate = "";
	};
	peek.addEventListener("pointerup", release, { signal });
	peek.addEventListener("pointercancel", release, { signal });
	peek.addEventListener(
		"click",
		(e) => {
			if (dragged) e.preventDefault();
			dragged = false;
		},
		{ signal },
	);
	return () => ctl.abort();
}
