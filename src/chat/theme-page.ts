// The theme the page shows (@whois/chat-protocol/theme), in one place, for
// the two things that need it: the look (look.ts), which applies a theme
// from an answer, the session's socket or `clear`, and the theme cards
// (cards/theme.ts), which edit it in place.
//
// A theme goes on <html> as its vars (themeVars: the --whisper-* colours
// the design system's mapping rule turns into every token,
// theme/design-system/src/tokens/presets.css), data-look (light or dark)
// and data-p10k-style (lean or rainbow: chat.css). It is kept for the tab
// in sessionStorage, vars and all, so the next chat page paints in it at
// once (ChatPreset.astro's inline script, which checks every value again).
//
// The cards don't talk to the session themselves: the look registers an
// editor here (`setEditor`), which previews at once and keeps the change
// (look.ts). With no editor (the /design-system catalogue) a card is
// drawn read-only.

import { DEFAULT_THEME, Theme, themeVars } from "@whois/chat-protocol/theme";

/** Where the tab's theme is kept between chat pages: `{ theme, vars }`. */
export const THEME_KEY = "chat-theme";

let current: Theme | null = null;
const listeners = new Set<() => void>();
let editor: ((t: Theme) => void) | null = null;

/** The theme the page shows: the last applied, else the tab's kept one
 *  (the pre-paint script put it on), else the default. */
export function themeOnPage(): Theme {
	if (current) return current;
	try {
		const kept = JSON.parse(sessionStorage.getItem(THEME_KEY) ?? "null") as { theme?: unknown } | null;
		const r = Theme.safeParse(kept?.theme);
		if (r.success) return (current = r.data);
	} catch {
		// storage off, or not ours
	}
	return (current = DEFAULT_THEME);
}

/** Sets `t`'s vars on <html> and nothing else: a preview (a colour picker
 *  dragged), which the next applied theme replaces. */
export function paintTheme(t: Pick<Theme, "paper" | "ink" | "accent" | "prompt">) {
	const html = document.documentElement;
	const vars = themeVars(t);
	html.dataset.look = vars["color-scheme"];
	html.dataset.p10kStyle = t.prompt;
	for (const [k, v] of Object.entries(vars)) html.style.setProperty(k, v);
}

/** Puts the page in `t`, keeps it for the tab, and tells the cards. */
export function applyTheme(t: Theme) {
	paintTheme(t);
	current = t;
	try {
		sessionStorage.setItem(THEME_KEY, JSON.stringify({ theme: t, vars: themeVars(t) }));
	} catch {
		// storage off: the page still shows it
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
