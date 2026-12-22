import { test, expect, POSTER_STUB } from "./fixtures/test";

/**
 * THE CARDS LOOK THE SAME, PIXEL FOR PIXEL, across a change meant to leave
 * them alone. Each runtime twin on /design-system/ (each `[data-twin]`'s
 * `[data-from=dom]` half, drawn by src/chat/cards) is screenshotted alone in
 * a 440px column (the chat's) and a 359px phone column, and compared with
 * 0 pixels allowed to differ.
 *
 * There is no committed baseline: it is made on a worktree of master, then
 * the branch is compared with it. Both runs point CARD_PIXELS_DIR at the
 * same directory outside the repo (playwright.config.ts puts the shots
 * there); without it the spec skips.
 *
 *   (master worktree) CARD_PIXELS_DIR=/tmp/card-pixels bunx playwright test card-pixels --update-snapshots
 *   (branch)          CARD_PIXELS_DIR=/tmp/card-pixels bunx playwright test card-pixels
 *
 * A kind the change is meant to redraw is listed in its PR, with crops.
 */

const COLUMNS = [
	{ name: "column", width: 440, viewport: { width: 1280, height: 900 } },
	{ name: "phone", width: 359, viewport: { width: 375, height: 812 } },
] as const;

test.skip(!process.env.CARD_PIXELS_DIR, "CARD_PIXELS_DIR names the baseline's directory");

for (const col of COLUMNS)
	test(`every runtime twin is pixel-equal at ${col.width}px`, async ({ page }) => {
		test.setTimeout(120_000);
		await page.setViewportSize(col.viewport);
		// The track fixtures' covers, on Spotify's CDN: the stub poster, so no run reaches it.
		await page.route("https://i.scdn.co/**", (route) => route.fulfill({ path: POSTER_STUB, contentType: "image/jpeg" }));
		// The chat's own stylesheets: the ones / links that the catalogue doesn't.
		const sheets = (html: string) => new Set([...html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map((m) => m[1]!));
		const catalogue = sheets(await (await page.request.get("/design-system/")).text());
		const chat = [...sheets(await (await page.request.get("/")).text())].filter((href) => !catalogue.has(href));
		expect(chat.length, "the chat's stylesheets").toBeGreaterThan(0);
		await page.goto("/design-system/");
		const n = await page.locator("[data-twin]").count();
		await expect(page.locator("[data-twin][data-drawn]")).toHaveCount(n);
		// Each runtime half alone, in a column of the width, styled as /
		// styles it (chat.css keys off .chat-page) but for the page's height
		// and its grain; the floating token panel gone.
		for (const url of chat) await page.addStyleTag({ url });
		await page.addStyleTag({
			content: `.ds-demo__twin { display: block !important; max-inline-size: none !important; }
				.ds-demo__twin > :not([data-from=dom]) { display: none !important; }
				.ds-demo__twin > [data-from=dom] { inline-size: ${col.width}px; }
				[data-token-controls] { display: none !important; }
				[data-from=dom].chat-page { min-height: 0 !important; transition: none !important; }
				[data-from=dom].chat-page::after { content: none !important; }
				[data-shot-off] { display: none !important; }`,
		});
		await page.locator("[data-from=dom]").evaluateAll((els) => els.forEach((e) => e.classList.add("chat-page")));
		// Every image loaded and decoded, the lazy ones too.
		await page.evaluate(async () => {
			await document.fonts.ready;
			await Promise.all(
				[...document.images].map((img) => {
					img.loading = "eager";
					return img.decode().catch(() => undefined);
				}),
			);
		});
		const keys = await page.locator("[data-twin]").evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.twin!));
		expect(keys.length).toBeGreaterThanOrEqual(7);
		// Each shot with the other twins hidden, so every twin sits in the same
		// place: one added above another can't move it by a fraction of a
		// pixel, which redraws its text.
		for (const key of keys) {
			await page.locator("[data-twin]").evaluateAll((els, k) => els.forEach((e) => e.toggleAttribute("data-shot-off", (e as HTMLElement).dataset.twin !== k)), key);
			await expect
				.soft(page.locator(`[data-twin="${key}"] > [data-from=dom]`), key)
				.toHaveScreenshot(`${key}-${col.name}.png`, { maxDiffPixels: 0, threshold: 0, animations: "disabled", caret: "hide" });
		}
	});
