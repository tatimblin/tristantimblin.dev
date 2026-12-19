// The theme the page shows (@whois/chat-protocol/theme), in one place, for
// the two things that need it: the look (look.ts), which applies a theme
// from an answer or the session's socket, and the theme cards
// (cards/theme.ts), which edit it in place.
//
// A theme goes on <html> as its three colours (themeVars: --theme-paper,
// --theme-ink, --theme-accent, the registered properties every token
// derives from in theme/design-system/src/tokens/theme.css) and
// data-p10k-style (lean or rainbow: chat.css). The visitor's theme is saved
// in localStorage (THEME_KEY, `{ theme }`), and the painter in
// Layout.astro's <head> puts it on every page of the site before first
// paint. Paper is the CSS default, so a theme that is the default is not
// saved: applying it removes the entry ("reset the theme").
//
// What saves: a theme set (set_theme's card), edited or restored. A
// session's view (its link, heard on the socket) only paints: whoever opens
// a link sees its look without it becoming their own. The view last shown is
// kept for the tab (sessionStorage VIEW_KEY, `{ id, theme }`), so a reload
// of the same link paints it before first paint (the painter prefers it when
// ?s names that id) rather than flashing the saved theme first.
//
// One source of truth: the saved theme is read from storage every time it
// is asked for, never cached, so a Clear on another page (the painter's) or
// a set or clear in another tab (the `storage` event) is what the chat sees
// next. The one thing held here is the session view showing, if any, which
// the look sets again each time it mounts (`mountTheme`).
//
// The cards don't talk to the session themselves: the look registers an
// editor here (`setEditor`), which previews at once and keeps the change
// (look.ts). With no editor (the /design-system catalogue) a card is
// drawn read-only.

import { DEFAULT_THEME, sameTheme, Theme, themeVars } from "@whois/chat-protocol/theme";

/** Where the visitor's theme is saved: `{ theme }`. The painter in
 *  Layout.astro reads the same key. */
export const THEME_KEY = "theme";
/** Where the tab keeps the session view last shown: `{ id, theme }`. The
 *  painter reads it too. */
export const VIEW_KEY = "theme-view";
/** What the painter dispatches on window after its Clear: the saved theme
 *  changed in this tab. */
export const THEME_CHANGED = "site-theme-change";

/** A session's view painting over the saved theme, if one is showing. */
let shown: Theme | null = null;
const listeners = new Set<() => void>();
let editor: ((t: Theme) => void) | null = null;

/** The saved theme, else the default: read from storage each time. */
export function savedTheme(): Theme {
	try {
		const kept = JSON.parse(localStorage.getItem(THEME_KEY) ?? "null") as { theme?: unknown } | null;
		const r = Theme.safeParse(kept?.theme);
		if (r.success) return r.data;
	} catch {
		// storage off, or not ours
	}
	return DEFAULT_THEME;
}

/** The view the tab last showed for session `id`, if it was that one's. */
export function keptView(id: string): Theme | null {
	try {
		const kept = JSON.parse(sessionStorage.getItem(VIEW_KEY) ?? "null") as { id?: unknown; theme?: unknown } | null;
		const r = Theme.safeParse(kept?.theme);
		if (kept?.id === id && r.success) return r.data;
	} catch {
		// storage off, or not ours
	}
	return null;
}

/** The theme the page shows: a session's view, else the saved one, else
 *  the default. */
export const themeOnPage = (): Theme => shown ?? savedTheme();

/** The look mounting (a load, or a swap back onto the chat): what shows is
 *  the saved theme, or, on a session's link, the view the tab kept for it
 *  (the painter put it on) until the session says otherwise. */
export function mountTheme(session: string | null) {
	shown = session ? keptView(session) : null;
}

/** Sets `t`'s colours on <html> and nothing else: a preview (a colour
 *  picker dragged), which the next applied theme replaces. */
export function paintTheme(t: Pick<Theme, "paper" | "ink" | "accent" | "prompt">) {
	const html = document.documentElement;
	html.dataset.p10kStyle = t.prompt;
	for (const [k, v] of Object.entries(themeVars(t))) html.style.setProperty(k, v);
}

const tell = () => {
	for (const f of listeners) f();
};

/** Puts the page in `t`, the visitor's own now (set, edited or restored):
 *  saved for every page, or, being the default, the saved one removed. */
export function applyTheme(t: Theme) {
	paintTheme(t);
	shown = null;
	try {
		if (sameTheme(t, DEFAULT_THEME)) localStorage.removeItem(THEME_KEY);
		else localStorage.setItem(THEME_KEY, JSON.stringify({ theme: t }));
	} catch {
		// storage off: the page still shows it
	}
	tell();
}

/** Shows session `id`'s view `t` without saving it, and keeps it for the
 *  tab, for a reload of the link. */
export function showView(t: Theme, id: string) {
	paintTheme(t);
	shown = t;
	try {
		sessionStorage.setItem(VIEW_KEY, JSON.stringify({ id, theme: t }));
	} catch {
		// storage off
	}
	tell();
}

/** Leaves any session's view for the saved theme (else paper). */
export function showSaved() {
	shown = null;
	try {
		sessionStorage.removeItem(VIEW_KEY);
	} catch {
		// storage off
	}
	paintTheme(savedTheme());
	tell();
}

// The saved theme changed elsewhere: another tab (`storage`), or the
// painter's Clear in this one. Unless a session's view is showing, the page
// takes it, and the cards hear it.
if (typeof window !== "undefined") {
	const changed = () => {
		if (shown) return;
		paintTheme(savedTheme());
		tell();
	};
	window.addEventListener("storage", (e) => {
		if (e.key === THEME_KEY || e.key === null) changed();
	});
	window.addEventListener(THEME_CHANGED, changed);
}

/** Hears every theme applied; answers how to stop. */
export function onTheme(f: () => void): () => void {
	listeners.add(f);
	return () => listeners.delete(f);
}

/** The look's editor: applies a theme a card asks for and keeps it (the
 *  session, when there is one). Answers how to take it away again, when
 *  the page goes. */
export function setEditor(f: (t: Theme) => void): () => void {
	editor = f;
	return () => void (editor === f && (editor = null));
}

/** Whether a card may edit the theme here. */
export const canEdit = () => editor !== null;

/** A card asks for `t` (already made readable): the page shows it at once. */
export const editTheme = (t: Theme) => editor?.(t);
