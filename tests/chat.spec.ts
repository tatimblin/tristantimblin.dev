import { readFileSync } from "node:fs";
import { test, expect, type Page } from "./fixtures/test";

/**
 * THE /chat TERMINAL (src/pages/chat.astro, src/terminal/client.ts). The
 * build has no PUBLIC_ASK_URL, so the core runs in the page: the suggested
 * questions answer from the bundled bike log, and a typed question says the
 * AI isn't on. The Spotify feed (worker/src/tools/music.ts's SPOTIFY_SSE_URL)
 * is refused, so nothing here reaches the network.
 */

const SSE = "https://spotify-stream-player-j2yxapx3oa-uk.a.run.app/**";
const PROMPT = "you@tristan ~ $";

/** What the terminal shows, one string, xterm's non-breaking spaces as spaces. */
const screenText = (page: Page) =>
	page.locator("#terminal .xterm-rows").evaluate((el) => (el.textContent ?? "").replace(/ /g, " "));

/** Opens /chat and waits for the opening to finish and the prompt to show. */
async function open(page: Page) {
	await page.route(SSE, (route) => route.abort());
	await page.goto("/chat/");
	await expect(page.locator("#terminal .th")).toBeVisible({ timeout: 15_000 });
	await expect.poll(() => screenText(page), { timeout: 15_000 }).toContain(PROMPT);
}

/** How many prompts the terminal shows: one more once an answer is done. */
const prompts = async (page: Page) => (await screenText(page)).split(PROMPT).length - 1;

test.describe("/chat", () => {
	test("opens with the heading and the suggestions", async ({ page }) => {
		await open(page);
		const heading = page.locator("#terminal .th");
		await expect(heading).toContainText("Hi, I'm an uploaded copy of Tristan");
		await expect(heading.locator(".th-link")).toHaveText(["his bike rides", "what he's listening to"]);
		const suggestions = page.locator("#terminal-suggest button");
		await expect(suggestions).toHaveText([
			"how far have you biked?",
			"what are you listening to?",
			"how much did you ride last month?",
			"help",
		]);
	});

	test("a suggestion draws the rides widget with an unclipped sticker", async ({ page }) => {
		await open(page);
		await page.locator("#terminal-suggest button", { hasText: "how far have you biked?" }).click();
		const box = page.locator("#terminal .tw-box.tw-biking");
		await expect(box).toBeVisible({ timeout: 15_000 });
		await expect(box.locator(".tw-value")).toContainText("mi");
		const sticker = box.locator(".tw-sticker");
		await expect(sticker).toBeAttached();
		// The sticker hangs over the box's edge: its decoration must not clip it.
		const deco = sticker.locator("xpath=ancestor::div[contains(concat(' ', @class, ' '), ' xterm-decoration ')]");
		await expect(deco).toHaveClass(/\bhas-sticker\b/);
		await expect(deco).toHaveCSS("overflow", "visible");
	});

	test("a typed question says the AI isn't switched on", async ({ page }) => {
		await open(page);
		const before = await prompts(page);
		await page.locator("#terminal .xterm-helper-textarea").focus();
		for (const key of "who are you") await page.keyboard.press(key === " " ? "Space" : key);
		await page.keyboard.press("Enter");
		await expect.poll(() => screenText(page), { timeout: 15_000 }).toContain("it isn't switched on yet");
		await expect.poll(() => prompts(page)).toBe(before + 1);
	});

	test("a heading phrase asks its question", async ({ page }) => {
		await open(page);
		await page.locator("#terminal .th-link", { hasText: "his bike rides" }).click();
		await expect.poll(() => screenText(page), { timeout: 15_000 }).toContain(`${PROMPT} how far have you biked?`);
		await expect(page.locator("#terminal .tw-box.tw-biking")).toBeVisible({ timeout: 15_000 });
	});

	test("publishes the datasets the /ask Worker reads, as in src/data", async ({ request }) => {
		const res = await request.get("/chat-data/bike-stats.csv");
		expect(res.status()).toBe(200);
		expect(res.headers()["content-type"]).toContain("text/csv");
		expect(await res.text()).toBe(readFileSync("src/data/bike-stats.csv", "utf8"));
	});
});
