import { test, expect, type Locator, type Page } from "./fixtures/test";
import sharp from "sharp";
import { paint, PRESETS, saveTheme } from "./fixtures/theme";

/**
 * THE HALFTONE FOLLOWS THE THEME.
 *
 * <dotted-grid> reads its tone from --dg-* custom properties (src/styles/halftone.css;
 * its inks are the theme's) and re-reads them when <html>'s class / style
 * changes (the theme's three colours are inline style there). These check the RESULT, in pixels, on a reduced-motion frame (the video
 * paused on its first frame, no intro), so they hold whatever the tuning is
 * as long as it stays sane:
 *
 *   - paper: the frame stays mostly paper. The failure this guards is FLOODING —
 *     negative polarity (or a gamma far too low) on a clip that is mostly
 *     shadow (the suite's stub is the fabric clip), turns the card into a slab of ink.
 *   - night: the frame stays mostly dark.
 *   - a raw theme change, with no event, repaints a grid that is not animating.
 */

test.use({
	launchOptions: { args: ["--use-gl=angle", "--enable-webgl", "--ignore-gpu-blocklist"] },
	viewport: { width: 1440, height: 900 },
});

/** Mean luma (0..1) and the share of pixels darker than mid grey ("ink"). */
async function measure(el: Locator) {
	const png = await el.screenshot();
	const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
	let sum = 0;
	let ink = 0;
	const n = info.width * info.height;
	for (let i = 0; i < data.length; i += info.channels) {
		const l = (0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]) / 255;
		sum += l;
		if (l < 0.5) ink++;
	}
	return { mean: sum / n, ink: ink / n };
}

async function openHome(page: Page, theme: "paper" | "night") {
	await page.emulateMedia({ reducedMotion: "reduce" });
	if (theme === "night") await saveTheme(page, PRESETS.night);
	await page.goto("/2026/");
	const grid = page.locator(".wx-videos dotted-grid");
	await expect(grid).toHaveAttribute("data-ready", "true", { timeout: 15_000 });
	await page.waitForTimeout(500); // the first frame's one-shot paint
	return grid;
}

test("paper: the videos card's halftone stays mostly paper (no flooding)", async ({ page }) => {
	const grid = await openHome(page, "paper");
	const { mean, ink } = await measure(grid);
	expect(mean, "mean brightness on cream").toBeGreaterThan(0.6);
	expect(ink, "share of the frame in ink").toBeLessThan(0.4);
});

test("night: the videos card's halftone stays mostly dark", async ({ page }) => {
	const grid = await openHome(page, "night");
	const { mean } = await measure(grid);
	expect(mean, "mean brightness on dark").toBeLessThan(0.3);
});

test("a raw theme flip repaints a paused grid, with no event", async ({ page }) => {
	const grid = await openHome(page, "paper");
	const before = await measure(grid);
	expect(before.mean).toBeGreaterThan(0.6);

	// Exactly what the painter changes on <html> — the theme's three colours,
	// inline — and nothing else: no `themechange` event, no call into the element.
	await paint(page, PRESETS.night);
	await expect
		.poll(async () => (await measure(grid)).mean, { timeout: 5_000 })
		.toBeLessThan(0.3);
});
