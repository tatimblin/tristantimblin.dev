import { test, expect, type Page } from "./fixtures/test";

/**
 * NOW PLAYING, UNASKED (src/chat/unasked.ts). /chat opens the
 * spotify-stream-player stream soon after it loads; when a track is playing
 * and the visitor has been quiet for a few seconds, it posts the track card
 * as a turn with no question. Off under automation unless
 * `window.__chatUnasked` is true and `window.__chatLiveFeed` names the
 * stream, so the other specs never see it. The stream is routed here.
 */

const SSE = "https://spotify-stream-player-j2yxapx3oa-uk.a.run.app/";
const log = (page: Page) => page.locator("#chat-log");
const turns = (page: Page) => log(page).locator(".chat-turn");

const TRACK = {
	track: "New Slang",
	artists: "The Shins",
	album: "Oh, Inverted World",
	url: "https://open.spotify.com/track/x",
	progress: 72_000,
	duration: 231_000,
	playing: true,
};

/** Answers the stream with one message (`null`: it never answers). */
async function stream(page: Page, message: Partial<typeof TRACK> | null) {
	await page.route(`${SSE}**`, (route) => {
		if (!message) return;
		return route.fulfill({
			status: 200,
			headers: { "content-type": "text/event-stream", "access-control-allow-origin": "*" },
			body: `retry: 86400000\ndata: ${JSON.stringify({ ...TRACK, ...message, time: new Date().toISOString() })}\n\n`,
		});
	});
}

test.describe("/chat's unasked now playing", () => {
	test.beforeEach(async ({ page }) => {
		await page.addInitScript((url) => {
			const w = window as { __chatLiveFeed?: string; __chatUnasked?: boolean };
			w.__chatLiveFeed = url;
			w.__chatUnasked = true;
		}, SSE);
	});

	test("posts the playing track once, with no question, after a few quiet seconds", async ({ page }) => {
		await stream(page, {});
		await page.goto("/chat/");
		const card = log(page).getByRole("figure", { name: "spotify · now playing" });
		await expect(card).toBeVisible({ timeout: 15_000 });
		await expect(turns(page)).toHaveCount(1);
		await expect(turns(page).first()).toHaveClass(/chat-unasked/);
		await expect(card).toContainText("New Slang");
		await expect(card.getByRole("progressbar", { name: "how far into the track" })).toHaveAttribute("aria-valuemax", "231");
		// Posted once: still one turn a while later.
		await page.waitForTimeout(4_000);
		await expect(turns(page)).toHaveCount(1);
	});

	test("posts nothing while nothing is playing", async ({ page }) => {
		await stream(page, { playing: false });
		await page.goto("/chat/");
		await page.waitForTimeout(6_000);
		await expect(turns(page)).toHaveCount(0);
	});
});
