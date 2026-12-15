// set_theme: changes how the /chat page looks, to one of a closed set of
// presets (@whois/chat-protocol/session PRESETS): paper, the default, and
// night, sky and matcha. The first tool that does something rather than
// tell something (`effect: "view"`): it changes the session's view
// (worker/src/session/), so every page open on the session's link, and an
// agent working in it, sees the same look until the session expires, a day
// after its last change. Without a session (no binding), the theme widget
// still changes the page that asked, and nothing is kept.
//
// "clear" and "reset" are paper. Typing `clear` alone is the page's own
// command (a new conversation, the default look), never this tool.

import { z } from "zod";
import { DEFAULT_PRESET, Preset, PRESET_EMOJI, PRESETS, SESSION_TTL_HOURS as HOURS, THEME_KEY } from "@whois/chat-protocol/session";
import { theme } from "@whois/chat-protocol/cards";
import type { ThemeData } from "@whois/chat-protocol/cards/theme";
import { defineCapability } from "../core/capability";

export const ThemeInput = z
	.object({
		preset: Preset.describe("paper (the default: warm paper, dark ink; also what reset means), night (dark blue, warm accent), sky (pale blue) or matcha (pale green)."),
	})
	.strict();

/** The words that name a preset in a question: each preset's own name,
 *  "dark" for night, and the ones that mean paper. */
const WORDS: Record<string, Preset> = {
	...(Object.fromEntries(PRESETS.map((p) => [p, p])) as Record<Preset, Preset>),
	dark: "night",
	light: DEFAULT_PRESET,
	default: DEFAULT_PRESET,
	reset: DEFAULT_PRESET,
	clear: DEFAULT_PRESET,
};
const WORD = `(${Object.keys(WORDS).join("|")})`;
const NAMED = [
	new RegExp(`^(?:please )?(?:(?:set|change|switch|make) )?(?:the )?(?:theme|colou?rs?|look)(?: to)? ${WORD}$`),
	new RegExp(`^${WORD} (?:theme|mode)$`),
];

/** The questions that run it free: "theme night", "set the theme to sky",
 *  "matcha theme", "night mode", "reset the theme", "clear theme". */
export function parseTheme(q: string): { preset: Preset } | null {
	const n = q.trim().toLowerCase().replace(/[?.!\s]+$/, "").replace(/\s+/g, " ");
	if (/^(?:reset|clear) (?:the )?(?:theme|colou?rs?|look)$/.test(n)) return { preset: DEFAULT_PRESET };
	for (const re of NAMED) {
		const m = re.exec(n);
		if (m) return { preset: WORDS[m[1]!]! };
	}
	return null;
}

export const themeText = (r: ThemeData) =>
	r.preset === DEFAULT_PRESET
		? `Back to paper${r.shared ? ` on this link for ${HOURS} hours` : ""}.`
		: `Switched to ${r.preset}${r.shared ? `. It stays on this link for ${HOURS} hours` : ""}.`;

export const setTheme = defineCapability({
	name: "set_theme",
	topic: "the page's colours",
	hint: "the page's colours",
	effect: "view",
	description: `Changes this chat page's colours to a preset: paper (the default), night, sky or matcha. The change goes to the conversation's session, so anyone with its link sees it, and it lasts ${HOURS} hours after the last change. paper resets it. Draws a small card with the preset.`,
	route: "When the visitor asks to change how the page looks (its theme, its colours, dark or light), call set_theme with the closest preset; paper resets it.",
	input: ThemeInput,
	trust: "own",
	emoji: {
		key: THEME_KEY,
		mood: "🎨✅",
		word: "on",
		// 🎨 and a preset's emoji (the page's key sends the next one): that
		// preset; a preset's emoji alone, too (but 📄: paper is the reset).
		asks: { "": "theme night", ...Object.fromEntries(PRESETS.map((p) => [PRESET_EMOJI[p], `theme ${p}`])) },
		also: Object.fromEntries(PRESETS.filter((p) => p !== DEFAULT_PRESET).map((p) => [PRESET_EMOJI[p], `theme ${p}`])),
	},
	sources: [],
	run: async ({ preset }, ctx): Promise<ThemeData> => {
		const s = ctx.session?.();
		if (!s) return { preset, shared: false };
		const v = await s.apply({ theme: preset });
		return { preset: v.view.theme, shared: true, expiresAt: v.expiresAt };
	},
	toModel: (r) => (r ? { preset: r.preset, shared: r.shared, ...(r.shared ? { lasts: `${HOURS} hours` } : {}) } : null),
	facts: (r) => (r ? [r.preset, HOURS] : []),
	toText: (r) => (r ? themeText(r) : "I couldn't change the colours just now."),
	toWidget: (r) => (r ? theme.make(r) : null),
	suggestions: [],
	examples: ["set the theme to night", "reset the theme"],
	templates: [{ id: "theme.set", parse: parseTheme }],
});
