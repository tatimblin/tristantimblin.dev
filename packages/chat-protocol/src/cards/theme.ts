// kind "theme" v2: the page's theme (../theme.ts), as set_theme left it
// (its colours, its prompt line, or both). The page applies `theme` when it draws the
// card (and an open page on the same session hears it on the live socket);
// the card is the receipt, drawn as a design system's token sheet: each
// colour's swatch and hex, the ink's and accent's contrast on the paper,
// the two colours derived from them, and the prompt's style. `shared`
// says the change went to a session, so whoever holds its link sees it
// until `expiresAt`.
//
//   ╭┄ THEME ┄ matcha latte ┄┄┄┄┄┄┄┄┄┄┄┄┄╮
//   ┆ ██ paper    #eef0e2                 ┆
//   ┆ ██ ink      #2a3122   11.2:1 AAA    ┆
//   ┆ ██ accent   #6f8f3a    3.9:1 AA·lg  ┆
//   ┆ ▒▒ soft     #8f977c   derived       ┆
//   ┆ ░░ line     #d5dac2   derived       ┆
//   ┆ ❯  prompt   rainbow                 ┆
//   ┆ Aa Space Mono · DM Sans             ┆
//   ┆ on this link for 24 hours           ┆
//   ╰┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄╯
//
// `vars` and `contrast` are worked out from `theme` (`themeData`), carried
// so the text, a model and an agent read them without the math. The page
// works them out again as the card is edited.

import * as z from "zod/mini";
import { SHARED_FOR } from "../session";
import { contrast, derived, Hex, Theme } from "../theme";
import { defineCard } from "./define";

export const ThemeData = z.object({
	theme: Theme,
	/** The derived colours, as hexes. */
	vars: z.object({ soft: Hex, line: Hex }),
	/** The ink's and accent's contrast ratios on the paper. */
	contrast: z.object({ ink: z.number().check(z.gte(1), z.lte(21)), accent: z.number().check(z.gte(1), z.lte(21)) }),
	/** True when the change went to a session (its link shows it). */
	shared: z._default(z.boolean(), false),
	/** When the session forgets it, ms since the epoch. */
	expiresAt: z.optional(z.int().check(z.positive())),
	/** Without a session, the tool can't know the page's theme: the half
	 *  it changed, which the page applies over its own (the palette, or
	 *  the prompt's style). Absent: the whole theme applies. */
	only: z.optional(z.enum(["palette", "prompt"])),
});
export type ThemeData = z.infer<typeof ThemeData>;

/** A theme's card data: the theme, what it derives, and its ratios. */
export function themeData(theme: Theme, shared = false, expiresAt?: number): ThemeData {
	const ratio = (c: string) => Math.round(contrast(c, theme.paper) * 10) / 10;
	return {
		theme,
		vars: derived(theme),
		contrast: { ink: ratio(theme.ink), accent: ratio(theme.accent) },
		shared,
		...(expiresAt !== undefined ? { expiresAt } : {}),
	};
}

export const theme = defineCard({
	kind: "theme",
	v: 2,
	schema: ThemeData,
	// "theme: matcha latte (paper #eef0e2, ink #2a3122, accent #6f8f3a, prompt rainbow), on this link for 24 hours"
	text: ({ theme: t, shared }) => `theme: ${t.name} (paper ${t.paper}, ink ${t.ink}, accent ${t.accent}, prompt ${t.prompt})${shared ? `, ${SHARED_FOR}` : ""}`,
});
