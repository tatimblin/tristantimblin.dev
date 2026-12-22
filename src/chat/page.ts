// The chat's life across the site's ClientRouter: the chat starts on
// every arrival at / (Back and Forward too) and is torn down before the
// page is swapped away, EXCEPT when it's left for the writing tray opened
// over it: a post, /txt/<slug>/, from a quote card (or the index, /txt/, or
// /about/, by a link to it), dressed as the tray on the swap (sheet.ts, tray.ts). Then the chat is
// kept as it is: its whole <main>, live (the transcript as drawn,
// the follow-up chips, the prompt line and what's typed in it, the client
// running behind them, the session's socket), with where it was scrolled to and
// what had focus. While the tray is open that <main> is carried into each
// of its pages, behind it (`[data-sheet-backdrop]`, inert, dimmed), so the
// chat stays in sight over the tray's top. On the next arrival at /
// (Back, the tray's ×) the same <main> is put in place of the fresh one
// before the swap, so the chat comes back exactly as it was left; the
// client never restarts.
//
// A reply still streaming when a card is clicked is left to finish in the
// kept <main>: its request isn't aborted, its words land in the transcript
// while the post is read, and the session keeps its turn as it would have.
// Blocking the move until it's done would make the card dead for
// seconds; aborting would lose the answer.

import { start, type ChatElements } from "./client";
import type { Early } from "./early";
import { bootTray } from "./tray";
import { isChat, sheetMove, watchSheetMoves, type SwapEvent } from "./sheet";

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

/** The chat's column, when it's carried behind the open tray: there it
 *  scrolls inside itself (chat.css). On the chat the page itself scrolls. */
const behindTray = () => document.querySelector<HTMLElement>(".chat-sheet-backdrop #chat-scroll");

/** How far the chat is scrolled, wherever it is. */
const chatScrollTop = () => behindTray()?.scrollTop ?? window.scrollY;

/** Scrolls the chat back to `top`, wherever it is. */
function scrollChatTo(top: number) {
	const inner = behindTray();
	if (inner) inner.scrollTop = top;
	else window.scrollTo({ top, behavior: "instant" });
}

function elements(): ChatElements | null {
	// The page scrolls (chat.css): the follow watches the document.
	const scroller = byId("chat-scroll") && (document.scrollingElement as HTMLElement | null);
	const log = byId("chat-log");
	const form = byId<HTMLFormElement>("chat-form");
	const input = byId<HTMLInputElement>("chat-q");
	const suggestBar = byId("chat-suggest");
	const status = byId("chat-status");
	const opening = byId("chat-opening");
	const art = document.querySelector<HTMLElement>("[data-chat-art]");
	const lastLogin = document.querySelector<HTMLElement>("[data-last-login]");
	return scroller && log && form && input && suggestBar && status && opening ? { scroller, log, form, input, suggestBar, status, opening, art, lastLogin } : null;
}

/** Once per document: the listeners outlive every swap. Loaded by a dynamic
 *  import after the page's first paint (index.astro), so the page this
 *  document arrived at may have loaded already: it starts the chat at once. */
export function boot(takeEarly: () => Early | null) {
	const w = window as unknown as { __chatPage?: true };
	if (w.__chatPage) return;
	w.__chatPage = true;
	watchSheetMoves();
	// The open tray's ways closed, bound now, before it first comes up.
	bootTray();

	const arrive = () => {
		if (!isChat(location.pathname)) return;
		const back = restoring;
		restoring = null;
		if (back) {
			scrollChatTo(back.scrollTop);
			if (back.focus?.isConnected) back.focus.focus({ preventScroll: true });
			return;
		}
		const els = elements();
		if (els && !running) running = start({ ...els, early: takeEarly() });
	};
	document.addEventListener("astro:page-load", arrive);
	arrive();

	document.addEventListener("astro:before-swap", (e) => {
		const ev = e as SwapEvent;
		const here = document.querySelector<HTMLElement>(".chat-page");
		if (here && running && isChat(ev.from.pathname)) {
			// Off to the tray (a card's link, or Forward to one): keep
			// the chat as it is. Anywhere else: the chat ends.
			if (sheetMove(ev.from, ev.to, false) === "up") {
				kept = { main: here, scrollTop: chatScrollTop(), focus: document.activeElement as HTMLElement | null };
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
		if (kept.main.isConnected) kept.scrollTop = chatScrollTop();
		// The tray's open (sheet.ts dressed the page): the chat behind it.
		const backdrop = ev.newDocument.querySelector("[data-sheet-backdrop]");
		if (backdrop) {
			backdrop.append(kept.main);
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
		if (restoring) scrollChatTo(restoring.scrollTop);
		if (!isChat(location.pathname)) restoring = null;
	});
}
