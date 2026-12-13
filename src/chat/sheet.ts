// The writing tray on /chat: always there, docked at the foot of the chat as
// a peek (ChatLayout's link to /chat/writing/), and opened as a sheet over
// the chat on two kinds of page (ChatTrayLayout): the writing index,
// /chat/writing/, and a post, /chat/<slug>/. A quote card's link goes
// straight to the post, `/chat/<slug>/?q=<the line>#<section>`; same-origin,
// so the site's ClientRouter takes the click and the move is a client-side
// swap, while a middle click, a new tab, no JS or a reload still land on a
// real page that finds the line from its `?q=`.
//
// The moves are told apart by their two ends alone, never by history state:
// /chat → a tray page is the tray coming UP from its peek, a tray page →
// /chat is it going DOWN to it, the index → a post is NEXT inside the open
// tray, and a post → the index is PREV. `data-sheet-motion` = up | down |
// next | prev on <html> picks the view transition's animation for those
// moves only (src/chat/chat.css); every other navigation keeps the site's
// crossfade. It's set on the page being left before the view transition
// captures it (`astro:before-preparation`; the in-tray moves name the
// tray's content in the old picture too), and on the arriving document on
// the swap, which copies the new document's root attributes.
//
// Loaded by both ends (page.ts on /chat, tray.ts on the tray's pages), and
// nowhere else: it imports nothing of the router, so no other page pays for
// it.

/** The writing index in the tray. */
export const WRITING = "/chat/writing/";
/** A post's page in the chat: the tray, open at the post. */
export const ARTICLE = /^\/chat\/([a-z0-9-]+)\/?$/;
const SLUG = /^[a-z0-9-]+$/;
const SECTION = /^[\p{L}\p{N}_-]+$/u;

/** Whether a path is the writing index in the tray. */
export const isWriting = (path: string) => /^\/chat\/writing\/?$/.test(path);
/** The post a path is, for `/chat/<slug>/` (the index isn't one). */
export const articleSlug = (path: string) => (isWriting(path) ? null : (ARTICLE.exec(path)?.[1] ?? null));
/** Whether a path is one of the open tray's pages. */
export const isTray = (path: string) => isWriting(path) || articleSlug(path) !== null;
/** Whether a path is the chat. */
export const isChat = (path: string) => /^\/chat\/?$/.test(path);

/** The post in the tray over the chat, at the section, carrying the line to
 *  find (`?q=`); null for a slug that isn't one. */
export function articlePath(a: { slug: string; anchor?: string; text?: string }): string | null {
	if (!SLUG.test(a.slug) || a.slug === "writing") return null;
	const q = a.text ? `?q=${encodeURIComponent(a.text)}` : "";
	const hash = a.anchor && SECTION.test(a.anchor) ? `#${a.anchor}` : "";
	return `/chat/${a.slug}/${q}${hash}`;
}

export type SheetMove = "up" | "down" | "next" | "prev";

/** Which of the tray's moves a navigation is, by its two ends. */
export function sheetMove(from: Pick<URL, "pathname">, to: Pick<URL, "pathname">): SheetMove | null {
	if (isChat(from.pathname) && isTray(to.pathname)) return "up";
	if (isTray(from.pathname) && isChat(to.pathname)) return "down";
	if (isWriting(from.pathname) && articleSlug(to.pathname)) return "next";
	if (articleSlug(from.pathname) && isWriting(to.pathname)) return "prev";
	return null;
}

export interface SwapEvent extends Event {
	from: URL;
	to: URL;
	navigationType: "push" | "replace" | "traverse";
	newDocument: Document;
}

/** Follows a site path the way a click on a link to it would: the
 *  ClientRouter takes it (a swap, its view transition), with no import of
 *  the router here. */
export function followLink(path: string) {
	const a = document.createElement("a");
	a.href = path;
	a.hidden = true;
	document.body.append(a);
	a.click();
	a.remove();
}

/** For each tray entry in this document's history (the router's `index` in
 *  history.state): the entry of the chat the tray came up over, so a close
 *  from any depth goes back to it, and whether the entry just before it is
 *  the index the post was picked from. */
const chatUnder = new Map<number, number>();
const pickedFromIndex = new Set<number>();
const entry = () => {
	const i = (history.state as { index?: unknown } | null)?.index;
	return typeof i === "number" ? i : null;
};

/** How many entries back the chat under this tray is; null when the tray
 *  wasn't opened over the chat in this document (loaded directly). */
export function chatBehind(): number | null {
	const i = entry();
	const chat = i === null ? undefined : chatUnder.get(i);
	return chat === undefined || i === null ? null : i - chat;
}

/** Whether Back from here is the index this post was picked from. */
export const backIsWriting = () => {
	const i = entry();
	return i !== null && pickedFromIndex.has(i);
};

/** Closes the tray to its peek: back through history to the chat it came up
 *  over, as left; else (loaded directly) on to /chat/ as a link. */
export function closeTray() {
	const n = chatBehind();
	if (n) history.go(-n);
	else followLink("/chat/");
}

/** Marks the tray's moves on both pages, and notes each tray entry's way
 *  back. Once per document: the listeners outlive every swap. */
export function watchSheetMoves() {
	const w = window as unknown as { __chatSheetMoves?: true };
	if (w.__chatSheetMoves) return;
	w.__chatSheetMoves = true;
	const html = () => document.documentElement;
	document.addEventListener("astro:before-preparation", (e) => {
		const ev = e as unknown as { from: URL; to: URL };
		const move = sheetMove(ev.from, ev.to);
		if (move) html().dataset.sheetMotion = move;
		else delete html().dataset.sheetMotion;
	});
	let pending: { from: URL; to: URL; type: SwapEvent["navigationType"]; at: number | null } | null = null;
	document.addEventListener("astro:before-swap", (e) => {
		const ev = e as SwapEvent;
		const move = sheetMove(ev.from, ev.to);
		if (move) ev.newDocument.documentElement.dataset.sheetMotion = move;
		// The history entry is still the one being left.
		pending = { from: ev.from, to: ev.to, type: ev.navigationType, at: entry() };
	});
	// The history entry is the new one only once the swap has moved to it.
	document.addEventListener("astro:after-swap", () => {
		const p = pending;
		pending = null;
		const i = entry();
		if (!p || i === null || p.type === "traverse") return;
		chatUnder.delete(i);
		pickedFromIndex.delete(i);
		if (!isTray(p.to.pathname) || p.at === null) return;
		if (isChat(p.from.pathname)) chatUnder.set(i, p.at);
		else if (isTray(p.from.pathname) && chatUnder.has(p.at)) chatUnder.set(i, chatUnder.get(p.at)!);
		if (isWriting(p.from.pathname) && articleSlug(p.to.pathname) && p.type === "push") pickedFromIndex.add(i);
	});
}
