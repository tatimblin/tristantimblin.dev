// kind "prompt" v1: the prompt line changed by `configure_prompt`, or read
// back by the page's `cat ~/.p10k.zsh`. The page applies it when it draws
// the card (and an open page on the same session hears it on the live
// socket); the card is the receipt: the settings as ~/.p10k.zsh's lines
// (../p10k.ts). `shared`, as theme@1's: the change went to a session.
//
//   ╭┄ ~/.p10k.zsh ┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄╮
//   ┆ POWERLEVEL9K_STYLE                 rainbow  ┆
//   ┆ POWERLEVEL9K_PROMPT_LINES          1        ┆
//   ┆ …                                           ┆
//   ┆ shared on this link for 24 hours            ┆
//   ╰┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄╯

import { z } from "zod";
import { PromptConfig, SHARED_FOR } from "../session";
import { p10kFile } from "../p10k";
import { defineCard } from "./define";

// Every setting, without the config's defaults: a card says them all.
const { style, lines, transient, accent } = PromptConfig.shape;
export const PromptData = z.object({
	style: style.unwrap(),
	lines: lines.unwrap(),
	transient: transient.unwrap(),
	accent: accent.unwrap(),
	/** True when the change went to a session (its link shows it). */
	shared: z.boolean().default(false),
	/** When the session forgets it, ms since the epoch. */
	expiresAt: z.number().int().positive().optional(),
});
export type PromptData = z.infer<typeof PromptData>;

/** The card's title: the file it reads as. */
export const P10K_PATH = "~/.p10k.zsh";

export const prompt = defineCard({
	kind: "prompt",
	v: 1,
	schema: PromptData,
	text: (d) => `${P10K_PATH}:\n${p10kFile(d)}${d.shared ? `\n(shared ${SHARED_FOR})` : ""}`,
});
