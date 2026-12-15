import { CARDS } from "@whois/chat-protocol/cards";
import { FIXTURES } from "@whois/chat-protocol/cards/fixtures";
import { test, expect, type Page } from "./fixtures/test";

/**
 * NOW PLAYING, UNASKED (src/chat/unasked.ts). Once /chat has been quiet for
 * a few seconds, it asks the Worker's GET /now; when something is playing it
 * posts the track card as a turn with no question. Off under automation
 * unless `window.__chatUnasked` is true, so the other specs never see it.
 * GET /now is routed here, and the Spotify feed is refused.
 */

const SSE = "https://spotify-stream-player-j2yxapx3oa-uk.a.run.app/**";
const ASK = `http://127.0.0.1:${process.env.PW_STUB_PORT ?? 8797}`;
const log = (page: Page) => page.locator("#chat-log");
const turns = (page: Page) => log(page).locator(".chat-turn");

const TRACK = FIXTURES["track@1"].full;
const PLAYING = { playing: true, text: "New Slang", widget: { kind: "track", v: 1, data: TRACK, text: CARDS.get("track@1")!.text(TRACK as never) } };
const NOTHING = { playing: false, text: "Nothing's playing." };

/** Answers GET /now with `body`, and counts the checks. */
async function stubNow(page: Page, body: object) {
	const seen = { checks: 0 };
	await page.route(
		(url) => url.origin === ASK && url.pathname === "/now",
		(route) => {
			seen.checks++;
			return route.fulfill({ contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });
		},
	);
	return seen;
}

test.describe("/chat's unasked now playing", () => {
	test.beforeEach(async ({ page }) => {
		await page.addInitScript((url) => {
			const w = window as { __chatAskUrl?: string; __chatUnasked?: boolean };
			w.__chatAskUrl = url;
			w.__chatUnasked = true;
		}, ASK);
		await page.route(SSE, (route) => route.abort());
	});

	test("posts the playing track once, with no question, after a few quiet seconds", async ({ page }) => {
		await stubNow(page, PLAYING);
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
		const seen = await stubNow(page, NOTHING);
		await page.goto("/chat/");
		await expect.poll(() => seen.checks, { timeout: 10_000 }).toBeGreaterThan(0);
		await page.waitForTimeout(5_000);
		await expect(turns(page)).toHaveCount(0);
	});
});
