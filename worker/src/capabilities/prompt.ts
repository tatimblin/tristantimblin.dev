// configure_prompt: switches the /chat page's prompt line between its two
// looks, as Powerlevel10k draws them: lean (the default: plain text, the
// status over the ❯ line) and rainbow (coloured segments, all on one line).
// Like set_theme it changes the session's view (`effect: "view"`), so every
// page on the session's link, and an agent working in it, sees the same
// prompt until the session expires; without a session it changes only the
// page that asked.
//
// Free: "p10k rainbow", "prompt lean", "rainbow prompt", "set the prompt to
// lean". The page's bare `p10k` switches to the other look by asking one of
// these (src/chat/client.ts).

import { z } from "zod";
import { PROMPT_STYLES, type PromptStyle, SESSION_TTL_HOURS as HOURS } from "@whois/chat-protocol/session";
import { prompt } from "@whois/chat-protocol/cards";
import type { PromptData } from "@whois/chat-protocol/cards/prompt";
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

export const promptText = (d: PromptData) => `Prompt: ${d.style}${d.shared ? `. It stays on this link for ${HOURS} hours` : ""}.`;

export const configurePrompt = defineCapability({
	name: "configure_prompt",
	topic: "the prompt line",
	hint: "the prompt line",
	effect: "view",
	description: `Switches this chat page's prompt line between its two Powerlevel10k looks: lean (the default: plain text, two lines) or rainbow (coloured segments, one line). The change goes to the conversation's session, so anyone with its link sees it, for ${HOURS} hours after the last change.`,
	route: "When the visitor asks to change the prompt line (its look, lean or rainbow, or Powerlevel10k / p10k), call configure_prompt with the style.",
	input: PromptInput,
	trust: "own",
	sources: [],
	run: async ({ style }, ctx): Promise<PromptData> => {
		const s = ctx.session?.();
		if (!s) return { style, shared: false };
		const v = await s.apply({ prompt: { style } });
		return { style: v.view.prompt.style, shared: true, expiresAt: v.expiresAt };
	},
	toModel: (r) => (r ? { style: r.style, shared: r.shared, ...(r.shared ? { lasts: `${HOURS} hours` } : {}) } : null),
	facts: (r) => (r ? [r.style, HOURS] : []),
	toText: (r) => (r ? promptText(r) : "I couldn't change the prompt just now."),
	toWidget: (r) => (r ? prompt.make(r) : null),
	suggestions: [],
	examples: ["p10k rainbow", "set the prompt to lean"],
	templates: [{ id: "prompt.set", parse: parsePrompt }],
});
