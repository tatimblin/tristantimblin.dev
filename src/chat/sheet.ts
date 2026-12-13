// Reading a post from /chat: a real navigation (the site's ClientRouter) to
// the post's own page, at the quoted line, that slides up over the chat as
// a sheet and back down on Back. Loaded by both ends: the chat (client.ts,
// page.ts) and the post (PostLayout's script).
//
// - `readPost` moves to `/txt/<slug>/#<anchor>` with the quote in the new
//   history entry's state (`chatSheet`), and `info` CHAT_SHEET on the
//   navigation, so the move is told apart from every other one.
// - On the swap (`astro:before-swap`), the arriving document's <html> gets
//   `data-sheet` (the post's sheet look, PostLayout) and
//   `data-sheet-motion="up"`, or, leaving a sheet for /chat,
//   `data-sheet-motion="down"`: the view transition's animation for these
//   two moves only (src/styles/global.css); every other navigation keeps
//   the site's crossfade. The swap copies the new document's root
//   attributes, so they're set on it, not on the page being left.
// - The post reads the state (`sheetOf(history.state)`), so Forward and a
//   reload come back as the sheet; a post loaded directly has no state and
//   looks as it always does.

import { navigate } from "astro:transitions/client";
import type { ReadAction } from "../../worker/src/core/events";

/** The `info` a sheet navigation carries. */
export const CHAT_SHEET = "chat-sheet";

/** What the post reads of the history entry: the line to find. */
export interface SheetState {
	slug: string;
	anchor?: string;
	text: string;
	title?: string;
}

/** The sheet state in a history entry's state, if it has one. */
export function sheetOf(state: unknown): SheetState | null {
	const s = (state as { chatSheet?: unknown } | null)?.chatSheet as Partial<SheetState> | undefined;
	return s && typeof s.slug === "string" && typeof s.text === "string" ? (s as SheetState) : null;
}

/** The post's path on this site, at the section. */
export const sheetPath = (a: Pick<SheetState, "slug" | "anchor">) => `/txt/${a.slug}/${a.anchor ? `#${a.anchor}` : ""}`;

/** The post a path is, for `/txt/<slug>/`. */
export const postSlug = (path: string) => /^\/txt\/([a-z0-9-]+)\/?$/.exec(path)?.[1] ?? null;
/** Whether a path is the chat. */
export const isChat = (path: string) => /^\/chat\/?$/.test(path);

/** Moves to the post as a sheet over the chat. */
export function readPost(a: ReadAction): Promise<void> {
	const state: SheetState = { slug: a.slug, text: a.text, ...(a.anchor ? { anchor: a.anchor } : {}), ...(a.title ? { title: a.title } : {}) };
	return navigate(sheetPath(state), { state: { chatSheet: state }, info: CHAT_SHEET });
}

export interface SwapEvent extends Event {
	info?: unknown;
	to: URL;
	navigationType: "push" | "replace" | "traverse";
	newDocument: Document;
}

/** Whether a swap arrives at a post as the sheet: a card's move, or Back or
 *  Forward to an entry one made. */
export function arrivesAsSheet(ev: Pick<SwapEvent, "info" | "to" | "navigationType">): boolean {
	const slug = postSlug(ev.to.pathname);
	return slug !== null && (ev.info === CHAT_SHEET || (ev.navigationType === "traverse" && sheetOf(history.state)?.slug === slug));
}

/** Marks a sheet's arrival and departure on the swap. Once per document:
 *  the listener outlives every swap. */
export function watchSheetMoves() {
	const w = window as unknown as { __chatSheetMoves?: true };
	if (w.__chatSheetMoves) return;
	w.__chatSheetMoves = true;
	document.addEventListener("astro:before-swap", (e) => {
		const ev = e as SwapEvent;
		const html = ev.newDocument.documentElement;
		if (arrivesAsSheet(ev)) {
			html.dataset.sheet = "";
			html.dataset.sheetMotion = "up";
		} else if (document.documentElement.hasAttribute("data-sheet") && isChat(ev.to.pathname)) html.dataset.sheetMotion = "down";
	});
}
