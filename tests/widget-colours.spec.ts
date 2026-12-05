import { test, expect } from "./fixtures/test";

/**
 * THE WIDGETS' DATA COLOURS. Volo mirrors a chart people already read in
 * colour, so it carries it: GitHub's contribution greens (the --contrib-*
 * ramp), with a playoff loss in --negative. Pinned per theme to the values in
 * theme/design-system/src/tokens/themes/{light,dark}.css. (The GitHub card's
 * own colours are its languages', computed at build time: tests/github.spec.ts.)
 */

const THEMES = {
	light: { contrib2: "rgb(64, 196, 99)", contrib4: "rgb(33, 110, 57)", negative: "rgb(207, 34, 46)" },
	dark: { contrib2: "rgb(0, 109, 50)", contrib4: "rgb(57, 211, 83)", negative: "rgb(248, 81, 73)" },
} as const;

for (const [theme, c] of Object.entries(THEMES)) {
	test(`${theme}: Volo's greens and red`, async ({ page }) => {
		await page.addInitScript((t) => localStorage.setItem("theme", t), theme);
		await page.goto("/");
		await expect(page.locator("html")).toHaveAttribute("data-theme", theme);

		// The linescore's result strips, across every season's panel (the
		// hidden ones are in the DOM).
		await expect(page.locator('.wx-volo th[data-result="W"] .wx-vl-strip').first()).toHaveCSS("background-color", c.contrib2);
		// The chart's finals: the title won, and the ones lost.
		await expect(page.locator('.wx-volo .wx-vl-dot[data-result="W"]').first()).toHaveCSS("background-color", c.contrib4);
		await expect(page.locator('.wx-volo .wx-vl-dot[data-result="L"]').first()).toHaveCSS("background-color", c.negative);
	});
}
