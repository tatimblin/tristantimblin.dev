// Reading a post from /chat: a quote card's link goes to the post's chat
// page, `/chat/<slug>/?q=<the line>#<section>` (ChatArticleLayout), always a
// sheet: same-origin, so the site's ClientRouter takes the click and the
// move is a client-side swap; a middle click, a new tab, no JS or a reload
// still land on a real page that finds the line from its `?q=`.
//
// The moves are told apart by their two ends alone, never by history state:
// /chat → /chat/<slug>/ is the sheet coming UP over the chat, and
// /chat/<slug>/ → /chat is it going DOWN. On the swap (`astro:before-swap`)
// the arriving document's <html> gets `data-sheet-motion` = up | down, the
// view transition's animation for those two moves only (src/chat/chat.css);
// every other navigation keeps the site's crossfade. The swap copies the
// new document's root attributes, so they're set on it, not on the page
// being left.
//
// Loaded by both ends (page.ts on /chat, article.ts on /chat/<slug>/), and
// nowhere else: it imports nothing of the router, so no other page pays for
// it.

/** A post's page in the chat: the sheet. */
export const ARTICLE = /^\/chat\/([a-z0-9-]+)\/?$/;
const SLUG = /^[a-z0-9-]+$/;
const SECTION = /^[\p{L}\p{N}_-]+$/u;

/** The post a path is, for `/chat/<slug>/`. */
export const articleSlug = (path: string) => ARTICLE.exec(path)?.[1] ?? null;
/** Whether a path is the chat. */
export const isChat = (path: string) => /^\/chat\/?$/.test(path);

/** The post's sheet over the chat, at the section, carrying the line to
 *  find (`?q=`); null for a slug that isn't one. */
export function articlePath(a: { slug: string; anchor?: string; text?: string }): string | null {
	if (!SLUG.test(a.slug)) return null;
	const q = a.text ? `?q=${encodeURIComponent(a.text)}` : "";
	const hash = a.anchor && SECTION.test(a.anchor) ? `#${a.anchor}` : "";
	return `/chat/${a.slug}/${q}${hash}`;
}

export type SheetMove = "up" | "down";

/** Which of the sheet's moves a navigation is, by its two ends. */
export function sheetMove(from: Pick<URL, "pathname">, to: Pick<URL, "pathname">): SheetMove | null {
	if (isChat(from.pathname) && articleSlug(to.pathname)) return "up";
	if (articleSlug(from.pathname) && isChat(to.pathname)) return "down";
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

/** The history entry (the router's `index` in history.state) of each sheet
 *  that came up over the chat in this document: Back from it is the chat. */
const overChat = new Set<number>();
const entry = () => (history.state as { index?: unknown } | null)?.index;

/** Whether Back from here is the chat this sheet came up over. */
export const backIsChat = () => {
	const i = entry();
	return typeof i === "number" && overChat.has(i);
};

/** Marks the sheet's moves on the swap, and notes which entries came up over
 *  the chat. Once per document: the listeners outlive every swap. */
export function watchSheetMoves() {
	const w = window as unknown as { __chatSheetMoves?: true };
	if (w.__chatSheetMoves) return;
	w.__chatSheetMoves = true;
	let up = false;
	document.addEventListener("astro:before-swap", (e) => {
		const ev = e as SwapEvent;
		const move = sheetMove(ev.from, ev.to);
		up = move === "up";
		if (move) ev.newDocument.documentElement.dataset.sheetMotion = move;
	});
	// The history entry is the new one only once the swap has moved to it.
	document.addEventListener("astro:after-swap", () => {
		const i = entry();
		if (up && typeof i === "number") overChat.add(i);
		up = false;
	});
}
