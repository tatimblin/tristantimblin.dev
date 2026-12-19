// The writing tray on the chat (/): unseen until it's opened, then a sheet over
// the chat holding one of the main site's reading pages: the writing index,
// /txt/, a post, /txt/<slug>/, or /about/. A quote card's link goes straight to the
// post, `/txt/<slug>/?q=<the line>#<section>`; same-origin, so the site's
// ClientRouter takes the click and the move is a client-side swap. The page
// arriving is dressed as the tray on the swap (`dress`, below): its body is
// moved into the sheet the chat's page keeps as a <template> (ChatLayout),
// and the chat's look and styles come along with it. Only a move from the
// chat, on from a page already in the tray, or Back onto one, is dressed; a page
// loaded directly (a middle click, a new tab, no JS, a reload) is the plain
// page, as served.
//
// The moves are told apart by their two ends and whether the page left is
// the open tray, never by history state: the chat → a tray page is the tray
// coming UP from the foot of the screen, and the open tray → the chat is it
// going DOWN to it. `data-sheet-motion` = up | down on <html> picks the view
// transition's animation for those moves only (src/chat/chat.css); every
// other navigation keeps the site's crossfade. It's set on the page being
// left before the view transition captures it (`astro:before-preparation`),
// and on the arriving document on the swap, which copies the new document's
// root attributes.
//
// Loaded by the chat's page (page.ts, tray.ts), and nowhere else: it imports
// nothing of the router, so no other page pays for it.

/** A post's page. */
const ARTICLE = /^\/txt\/([a-z0-9-]+)\/?$/;
const SLUG = /^[a-z0-9-]+$/;
const SECTION = /^[\p{L}\p{N}_-]+$/u;

/** Whether a path is the writing index. */
export const isWriting = (path: string) => /^\/txt\/?$/.test(path);
/** The post a path is, for `/txt/<slug>/`. */
export const articleSlug = (path: string) => ARTICLE.exec(path)?.[1] ?? null;
/** Whether a path is one the tray can hold. */
export const isTray = (path: string) => isWriting(path) || articleSlug(path) !== null || /^\/about\/?$/.test(path);
/** Whether a path is the chat. */
export const isChat = (path: string) => path === "/";

/** The post, at the section, carrying the line to find (`?q=`); null for a
 *  slug that isn't one. */
export function articlePath(a: { slug: string; anchor?: string; text?: string }): string | null {
	if (!SLUG.test(a.slug)) return null;
	const q = a.text ? `?q=${encodeURIComponent(a.text)}` : "";
	const hash = a.anchor && SECTION.test(a.anchor) ? `#${a.anchor}` : "";
	return `/txt/${a.slug}/${q}${hash}`;
}

export type SheetMove = "up" | "down";
type Path = Pick<URL, "pathname">;

/** Which of the tray's moves a navigation is, by its two ends and whether
 *  the page left is the open tray. */
export function sheetMove(from: Path, to: Path, open: boolean): SheetMove | null {
	if (isChat(from.pathname) && isTray(to.pathname)) return "up";
	if (open && isChat(to.pathname)) return "down";
	return null;
}

/** Whether a navigation lands in the tray: up from the chat, or on from a
 *  page already in it. */
export const intoTray = (from: Path, to: Path, open: boolean) => isTray(to.pathname) && (open || isChat(from.pathname));

/** The open tray's sheet, when this page is one (dressed, below). */
export const openTray = () => document.querySelector<HTMLElement>("[data-sheet]");
const trayOpen = () => openTray() !== null;

/** The tray's sheet, from the chat's page (ChatLayout's <template>), kept
 *  for the moves on from a page already in the tray. */
let chrome: HTMLTemplateElement | null = null;

/** Dresses the arriving page as the tray: its body in the sheet, less its
 *  site header and footer (the sheet's bar stands in for them), and the
 *  styles it's leaving, which the swap then keeps rather than drops (the
 *  carried chat's, and the sheet's). */
function dress(doc: Document) {
	chrome = document.querySelector<HTMLTemplateElement>("template[data-sheet-chrome]") ?? chrome;
	if (!chrome) return;
	for (const el of doc.body.querySelectorAll(".site-header, .site-footer")) el.remove();
	const tray = chrome.content.cloneNode(true) as DocumentFragment;
	tray.querySelector("[data-sheet-scroll]")!.append(...doc.body.childNodes);
	doc.body.append(tray);
	// Less those it has already: the swap keeps only one copy of each, and
	// the rest would pile up on every move on.
	const key = (el: Element) => el.getAttribute("href") ?? el.textContent;
	const own = new Set([...doc.head.querySelectorAll("link[rel=stylesheet], style")].map(key));
	for (const style of document.head.querySelectorAll("link[rel=stylesheet], style")) if (!own.has(key(style))) doc.head.append(style.cloneNode(true));
}

/** The chat's look (its theme's colours, inline on <html>, and
 *  data-p10k-style) carried onto the arriving <html> where it sets none,
 *  into the tray and back down to the chat: the look the chat shows, which
 *  a session's link may have painted over the saved theme. data-sheet-look
 *  tells the painter (Layout.astro) to leave it, once, rather than paint
 *  the saved theme after the swap. */
function carryLook(doc: Document) {
	const root = doc.documentElement;
	for (const { name, value } of document.documentElement.attributes) {
		if (!name.startsWith("data-sheet") && !root.hasAttribute(name)) root.setAttribute(name, value);
	}
	root.setAttribute("data-sheet-look", "");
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
 *  from any depth goes back to it. */
const chatUnder = new Map<number, number>();
const entry = () => {
	const i = (history.state as { index?: unknown } | null)?.index;
	return typeof i === "number" ? i : null;
};

/** How many entries back the chat under this tray is; null when the tray
 *  wasn't opened over the chat in this document (a Forward onto a tray
 *  entry after a reload). */
export function chatBehind(): number | null {
	const i = entry();
	const chat = i === null ? undefined : chatUnder.get(i);
	return chat === undefined || i === null ? null : i - chat;
}

/** Closes the tray: back through history to the chat it came up
 *  over, as left; else (not opened over the chat in this document) on to
 *  the chat, /, as a link. */
export function closeTray() {
	const n = chatBehind();
	if (n) history.go(-n);
	else followLink("/");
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
		const move = sheetMove(ev.from, ev.to, trayOpen());
		if (move) html().dataset.sheetMotion = move;
		else delete html().dataset.sheetMotion;
	});
	let pending: { from: URL; tray: boolean; type: SwapEvent["navigationType"]; at: number | null } | null = null;
	document.addEventListener("astro:before-swap", (e) => {
		const ev = e as SwapEvent;
		const open = trayOpen();
		const move = sheetMove(ev.from, ev.to, open);
		if (move) ev.newDocument.documentElement.dataset.sheetMotion = move;
		// A traverse back onto a tray entry (from a tag page the tray linked
		// to) is dressed too: by then history.state is the entry arrived at.
		const at = entry();
		const tray = intoTray(ev.from, ev.to, open) || (ev.navigationType === "traverse" && at !== null && chatUnder.has(at));
		if (tray) dress(ev.newDocument);
		if (tray || move === "down") carryLook(ev.newDocument);
		// The history entry is still the one being left (but for a traverse).
		pending = { from: ev.from, tray, type: ev.navigationType, at };
	});
	// The history entry is the new one only once the swap has moved to it.
	document.addEventListener("astro:after-swap", () => {
		const p = pending;
		pending = null;
		const i = entry();
		if (!p || i === null || p.type === "traverse") return;
		// Read before the delete: a replace keeps its entry's index.
		const under = p.at === null ? undefined : chatUnder.get(p.at);
		chatUnder.delete(i);
		if (!p.tray || p.at === null) return;
		if (isChat(p.from.pathname)) chatUnder.set(i, p.at);
		else if (under !== undefined) chatUnder.set(i, under);
	});
}
