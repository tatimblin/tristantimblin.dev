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
import { DEFAULT_PRESET, PRESETS, SESSION_TTL_MS, type Preset } from "@whois/chat-protocol/session";
import { theme } from "@whois/chat-protocol/cards";
import { defineCapability } from "../core/capability";

const HOURS = SESSION_TTL_MS / 3_600_000;

export const ThemeInput = z
	.object({
		preset: z.enum(PRESETS).describe("paper (the default: warm paper, dark ink; also what reset means), night (dark blue, warm accent), sky (pale blue) or matcha (pale green)."),
	})
	.strict();

export interface ThemeResult {
	preset: Preset;
	/** True when the session kept it (its link shows it). */
	shared: boolean;
	expiresAt?: number;
}

/** A preset named in a question: "night", "dark" is night, "default",
 *  "reset" and "clear" are paper. */
function presetOf(word: string): Preset | null {
	if ((PRESETS as readonly string[]).includes(word)) return word as Preset;
	if (word === "dark") return "night";
	if (word === "default" || word === "reset" || word === "clear" || word === "light") return DEFAULT_PRESET;
	return null;
}

/** The questions that run it free: "theme night", "set the theme to sky",
 *  "matcha theme", "night mode", "reset the theme", "clear theme". */
export function parseTheme(q: string): { preset: Preset } | null {
	const n = q.trim().toLowerCase().replace(/[?.!\s]+$/, "").replace(/\s+/g, " ");
	if (/^(?:reset|clear) (?:the )?(?:theme|colou?rs?|look)$/.test(n)) return { preset: DEFAULT_PRESET };
	const word = "(paper|night|sky|matcha|dark|light|default|reset|clear)";
	const named =
		new RegExp(`^(?:please )?(?:(?:set|change|switch|make) )?(?:the )?(?:theme|colou?rs?|look)(?: to)? ${word}$`).exec(n) ??
		new RegExp(`^${word} (?:theme|mode)$`).exec(n);
	const p = named ? presetOf(named[1]!) : null;
	return p ? { preset: p } : null;
}

export const themeText = (r: ThemeResult) =>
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
	sources: [],
	run: async ({ preset }, ctx): Promise<ThemeResult> => {
		const s = ctx.session?.();
		if (!s) return { preset, shared: false };
		const v = await s.apply({ theme: preset });
		return { preset: v.view.theme, shared: true, expiresAt: v.expiresAt };
	},
	toModel: (r) => (r ? { preset: r.preset, shared: r.shared, ...(r.shared ? { lasts: `${HOURS} hours` } : {}) } : null),
	facts: (r) => (r ? [r.preset, HOURS] : []),
	toText: (r) => (r ? themeText(r) : "I couldn't change the colours just now."),
	toWidget: (r) => (r ? theme.make({ preset: r.preset, shared: r.shared, ...(r.expiresAt ? { expiresAt: r.expiresAt } : {}) }) : null),
	suggestions: [],
	templates: [{ id: "theme.set", parse: parseTheme }],
});
