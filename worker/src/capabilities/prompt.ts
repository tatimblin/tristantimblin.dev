// configure_prompt: changes the /chat page's prompt line, as Powerlevel10k's
// config does (@whois/chat-protocol/p10k): its style (lean or rainbow), its
// height (one line or two), the transient prompt, and ❯'s colour. Like
// set_theme it changes the session's view (`effect: "view"`), so every page
// on the session's link, and an agent working in it, sees the same prompt
// until the session expires; without a session it changes only the page
// that asked. Each answer is the whole config, as ~/.p10k.zsh's lines.
//
// Free, as a shell would take them: `typeset -g POWERLEVEL9K_<VAR>=<value>`
// (one or several, by `;`) and `p10k configure --style rainbow --lines 1
// --transient off --accent 76`, the command the page's wizard ends with. A
// bare `p10k configure` is the page's wizard (src/chat/p10k.ts), never
// this tool.

import { z } from "zod";
import { DEFAULT_PROMPT, PROMPT_STYLES, SESSION_TTL_HOURS as HOURS } from "@whois/chat-protocol/session";
import { parseConfigure, parseTypeset } from "@whois/chat-protocol/p10k";
import { prompt } from "@whois/chat-protocol/cards";
import type { PromptData } from "@whois/chat-protocol/cards/prompt";
import { defineCapability } from "../core/capability";

export const PromptInput = z
	.object({
		style: z.enum(PROMPT_STYLES).optional().describe("lean (the default: plain text segments) or rainbow (coloured segment blocks)."),
		lines: z.union([z.literal(1), z.literal(2)]).optional().describe("2 (the default: the status line over the ❯ line) or 1 (both on one line)."),
		transient: z.boolean().optional().describe("true (the default): an answered question keeps only ❯ before it; false: the whole prompt."),
		accent: z.number().int().min(0).max(255).nullable().optional().describe("❯'s colour as an xterm-256 index (e.g. 208 orange, 76 green, 39 blue, 170 pink); null: the theme's accent."),
	})
	.strict();

/** The config in a sentence. */
export function promptText(d: PromptData): string {
	const parts = [d.style, d.lines === 1 ? "one line" : "two lines", `transient ${d.transient ? "on" : "off"}`, d.accent === null ? "❯ in the theme's accent" : `❯ in colour ${d.accent}`];
	return `Prompt: ${parts.join(", ")}${d.shared ? `. It stays on this link for ${HOURS} hours` : ""}.`;
}

export const configurePrompt = defineCapability({
	name: "configure_prompt",
	topic: "the prompt line",
	hint: "the prompt line",
	effect: "view",
	description: `Changes this chat page's prompt line the way a Powerlevel10k config does: style (lean or rainbow), lines (1 or 2), transient (whether answered questions keep only ❯) and accent (❯'s xterm-256 colour, or null for the theme's). Give only what changes; no arguments reads the current config. The change goes to the conversation's session, so anyone with its link sees it, for ${HOURS} hours after the last change. Draws the config as ~/.p10k.zsh.`,
	route: "When the visitor asks to change the prompt line (its style, its height, the transient prompt, the ❯ colour, or Powerlevel10k / p10k settings), call configure_prompt with only what changes.",
	input: PromptInput,
	trust: "own",
	sources: [],
	run: async (input, ctx): Promise<PromptData> => {
		const s = ctx.session?.();
		if (!s) return { ...DEFAULT_PROMPT, ...input, shared: false };
		const v = await s.apply({ prompt: input });
		return { ...v.view.prompt, shared: true, expiresAt: v.expiresAt };
	},
	toModel: (r) => (r ? { style: r.style, lines: r.lines, transient: r.transient, accent: r.accent, shared: r.shared, ...(r.shared ? { lasts: `${HOURS} hours` } : {}) } : null),
	facts: (r) => (r ? [r.style] : []),
	toText: (r) => (r ? promptText(r) : "I couldn't change the prompt just now."),
	toWidget: (r) => (r ? prompt.make(r) : null),
	suggestions: [],
	examples: ["typeset -g POWERLEVEL9K_PROMPT_CHAR_OK_VIINS_FOREGROUND=208", "p10k configure --style rainbow --lines 1"],
	templates: [
		{ id: "prompt.typeset", parse: parseTypeset },
		{ id: "prompt.configure", parse: parseConfigure },
	],
});
