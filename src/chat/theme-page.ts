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
// a link sees its look without it becoming their own.
//
// The cards don't talk to the session themselves: the look registers an
// editor here (`setEditor`), which previews at once and keeps the change
// (look.ts). With no editor (the /design-system catalogue) a card is
// drawn read-only.

import { DEFAULT_THEME, sameTheme, Theme, themeVars } from "@whois/chat-protocol/theme";

/** Where the visitor's theme is saved: `{ theme }`. The painter in
 *  Layout.astro reads the same key. */
export const THEME_KEY = "theme";

let current: Theme | null = null;
const listeners = new Set<() => void>();
let editor: ((t: Theme) => void) | null = null;

/** The saved theme, else the default. */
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

/** The theme the page shows: the last applied, else the saved one (the
 *  painter put it on), else the default. */
export function themeOnPage(): Theme {
	return (current ??= savedTheme());
}

/** Sets `t`'s colours on <html> and nothing else: a preview (a colour
 *  picker dragged), which the next applied theme replaces. */
export function paintTheme(t: Pick<Theme, "paper" | "ink" | "accent" | "prompt">) {
	const html = document.documentElement;
	html.dataset.p10kStyle = t.prompt;
	for (const [k, v] of Object.entries(themeVars(t))) html.style.setProperty(k, v);
}

/** Puts the page in `t` and tells the cards. `save`: it's the visitor's
 *  own now (set, edited or restored), so it's saved for every page, or,
 *  being the default, the saved one is removed. */
export function applyTheme(t: Theme, save = true) {
	paintTheme(t);
	current = t;
	if (save) {
		try {
			if (sameTheme(t, DEFAULT_THEME)) localStorage.removeItem(THEME_KEY);
			else localStorage.setItem(THEME_KEY, JSON.stringify({ theme: t }));
		} catch {
			// storage off: the page still shows it
		}
	}
	for (const f of listeners) f();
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
