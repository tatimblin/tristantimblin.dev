// kind "prompt" v1: the prompt line's look changed by `configure_prompt`,
// lean or rainbow. The page applies it when it draws the card (and an open
// page on the same session hears it on the live socket); the card is the
// receipt, as theme@1's: the style, and `shared` when the change went to a
// session.
//
//   ╭┄ prompt ┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄╮
//   ┆ rainbow                      ┆
//   ┆ shared on this link for 24h  ┆
//   ╰┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄╯

import { z } from "zod";
import { PromptStyle, SHARED_FOR } from "../session";
import { defineCard } from "./define";

export const PromptData = z.object({
	style: PromptStyle,
	/** True when the change went to a session (its link shows it). */
	shared: z.boolean().default(false),
	/** When the session forgets it, ms since the epoch. */
	expiresAt: z.number().int().positive().optional(),
});
export type PromptData = z.infer<typeof PromptData>;

export const prompt = defineCard({
	kind: "prompt",
	v: 1,
	schema: PromptData,
	// "prompt: rainbow (shared on this link for 24 hours)"
	text: (d) => `prompt: ${d.style}${d.shared ? ` (shared ${SHARED_FOR})` : ""}`,
});
