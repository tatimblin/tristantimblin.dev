// kind "theme" v1: the page's look changed by `set_theme`. The page applies
// `preset` when it draws the card (and an open page on the same session
// hears it on the live socket); the card itself is the receipt: a swatch
// and the preset's name. `shared` says the change went to a session, so
// whoever holds its link sees it until `expiresAt`.
//
//   ╭┄ theme ┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄╮
//   ┆ ■ night                      ┆
//   ┆ shared on this link for 24h  ┆
//   ╰┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄╯

import { z } from "zod";
import { Preset } from "../session";
import { defineCard } from "./define";

export const ThemeData = z.object({
	preset: Preset,
	/** True when the change went to a session (its link shows it). */
	shared: z.boolean().default(false),
	/** When the session forgets it, ms since the epoch. */
	expiresAt: z.number().int().positive().optional(),
});
export type ThemeData = z.infer<typeof ThemeData>;

export const theme = defineCard({
	kind: "theme",
	v: 1,
	schema: ThemeData,
	// "theme: night (shared on this link for 24 hours)"
	text: (d) => `theme: ${d.preset}${d.shared ? " (shared on this link for 24 hours)" : ""}`,
});
