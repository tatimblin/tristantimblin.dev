// configure_prompt: switches the /chat page's prompt line between its two
// looks, as Powerlevel10k draws them: lean (the default: plain text, the
// status over the ❯ line) and rainbow (coloured segments, all on one line).
// The style is part of the page's theme (@whois/chat-protocol/theme), so
// this is set_theme with only the prompt changed: it patches the session's
// theme (`effect: "view"`), every page on the session's link and an agent
// working in it see the same prompt until the session expires, and it
// answers with the same theme card, so every look change has one receipt.
// Without a session it changes only the page that asked: the card says
// only the prompt applies, and the page keeps its own colours.
//
// Free: "p10k rainbow", "prompt lean", "rainbow prompt", "set the prompt to
// lean". The page's bare `p10k` switches to the other look by asking one of
// these (src/chat/client.ts).

import { z } from "zod";
import { SESSION_TTL_HOURS as HOURS } from "@whois/chat-protocol/session";
import { DEFAULT_THEME, PROMPT_STYLES, type PromptStyle } from "@whois/chat-protocol/theme";
import { theme } from "@whois/chat-protocol/cards";
import { themeData, type ThemeData } from "@whois/chat-protocol/cards/theme";
import { defineCapability } from "../core/capability";

export const PromptInput = z
	.object({
		style: z.enum(PROMPT_STYLES).describe("lean (the default: plain text, two lines) or rainbow (coloured segments, one line)."),
	})
	.strict();

const STYLE = `(${PROMPT_STYLES.join("|")})`;
const NAMED = [
	new RegExp(`^(?:p10k|prompt) ${STYLE}$`),
	new RegExp(`^${STYLE} prompt$`),
	new RegExp(`^(?:please )?(?:set|change|switch|make) (?:the )?prompt(?: to)? ${STYLE}$`),
];

/** The questions that run it free, or null. */
export function parsePrompt(q: string): { style: PromptStyle } | null {
	const n = q.trim().toLowerCase().replace(/[?.!\s]+$/, "").replace(/\s+/g, " ");
	for (const re of NAMED) {
		const m = re.exec(n);
		if (m) return { style: m[1] as PromptStyle };
	}
	return null;
}

export const promptText = (d: ThemeData) => `Prompt: ${d.theme.prompt}${d.shared ? `. It stays on this link for ${HOURS} hours` : ""}.`;

export const configurePrompt = defineCapability({
	name: "configure_prompt",
	topic: "the prompt line",
	hint: "the prompt line",
	effect: "view",
	description: `Switches this chat page's prompt line between its two Powerlevel10k looks: lean (the default: plain text, two lines) or rainbow (coloured segments, one line), keeping the page's colours. The change goes to the conversation's session, so anyone with its link sees it, for ${HOURS} hours after the last change. Draws the theme's card.`,
	input: PromptInput,
	trust: "own",
	sources: [],
	run: async ({ style }, ctx): Promise<ThemeData> => {
		const s = ctx.session?.();
		if (!s) return { ...themeData({ ...DEFAULT_THEME, prompt: style }), only: "prompt" };
		const v = await s.apply({ theme: { prompt: style } });
		return themeData(v.view.theme, true, v.expiresAt);
	},
	toModel: (r) => (r ? { style: r.theme.prompt, theme: r.theme.name, shared: r.shared, ...(r.shared ? { lasts: `${HOURS} hours` } : {}) } : null),
	facts: (r) => (r ? [r.theme.prompt, HOURS] : []),
	toText: (r) => (r ? promptText(r) : "I couldn't change the prompt just now."),
	toWidget: (r) => (r ? theme.make(r) : null),
	suggestions: [],
	examples: ["p10k rainbow", "set the prompt to lean"],
	templates: [{ id: "prompt.set", parse: parsePrompt }],
});
