import { test, expect, type Page } from "./fixtures/test";

/**
 * NOW PLAYING, UNASKED (src/chat/moments.ts). /chat opens the
 * spotify-stream-player stream soon after it loads; when a track is playing
 * and the visitor has been quiet for a few seconds, it posts the track card
 * as a turn with no question. Off under automation unless
 * `window.__chatUnasked` is true and `window.__chatLiveFeed` names the
 * stream, so the other specs never see it. The stream is routed here, and
 * so is the Worker's /live socket (src/chat/live-moments.ts), which pushes
 * the rest (a workout just saved).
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

const ASK = "https://ask.test";
/** A workout's card, as the Worker pushes it: ended 5 min ago, 25 left. */
const LIFT = {
	kind: "workout",
	key: "workout:a",
	at: 0,
	leftMs: 25 * 60_000,
	widget: { kind: "card", v: 1, text: "gym · today", data: { name: "hevy", title: "gym · today", parts: [{ type: "body", source: "lifting", groups: [{ group: "quadriceps", level: 1 }], live: { endedMinutesAgo: 5 } }] } },
};

/** A release's card, as the Worker pushes it: published 2 hours ago, 10 left. */
const RELEASE = {
	kind: "release",
	key: "release:tatimblin/dotgrid@v0.1.6",
	at: 0,
	leftMs: 10 * 60 * 60_000,
	widget: {
		kind: "card",
		v: 1,
		text: "GitHub · new release: v0.1.6 dotgrid (released just now). language: JavaScript",
		data: {
			name: "github",
			title: "GitHub · new release",
			parts: [{ type: "figure", source: "code", display: "v0.1.6", unit: "dotgrid", stats: [{ label: "language", value: "JavaScript" }], note: "released just now", href: "https://github.com/tatimblin/dotgrid/releases/tag/v0.1.6" }],
		},
	},
};

/** The /live socket: `first` on connect; returns a way to push more. */
async function moments(page: Page, first: unknown[] = []) {
	const pushes: ((m: unknown[]) => void)[] = [];
	await page.routeWebSocket(`${ASK.replace("https", "wss")}/live`, (ws) => {
		ws.send(JSON.stringify({ moments: first }));
		pushes.push((m) => ws.send(JSON.stringify({ moments: m })));
	});
	return (m: unknown[]) => pushes.forEach((p) => p(m));
}

test.describe("/chat's unasked moments", () => {
	test.beforeEach(async ({ page }) => {
		await page.addInitScript(
			([url, ask]) => {
				const w = window as { __chatLiveFeed?: string; __chatUnasked?: boolean; __chatAskUrl?: string };
				w.__chatLiveFeed = url;
				w.__chatUnasked = true;
				w.__chatAskUrl = ask;
			},
			[SSE, ASK],
		);
	});

	test("a workout saved mid-visit posts below the playing track", async ({ page }) => {
		await stream(page, {});
		const push = await moments(page);
		await page.goto("/");
		await expect(log(page).getByRole("figure", { name: "spotify · now playing" })).toBeVisible({ timeout: 15_000 });
		push([LIFT]);
		const gym = log(page).getByRole("figure", { name: "gym · today" });
		await expect(gym).toBeVisible({ timeout: 10_000 });
		await expect(turns(page)).toHaveCount(2);
		await expect(turns(page).last()).toHaveClass(/chat-unasked/);
		await expect(gym).toContainText("just finished · 5 min ago");
		await expect(turns(page).last()).toContainText("lifting");
	});

	test("a release just published posts over music, as of now, under the code tool's line", async ({ page }) => {
		await stream(page, {});
		await moments(page, [RELEASE]);
		await page.goto("/");
		const card = log(page).getByRole("figure", { name: "GitHub · new release" });
		await expect(card).toBeVisible({ timeout: 15_000 });
		await expect(card).toContainText("v0.1.6");
		await expect(card).toContainText("dotgrid");
		await expect(card).toContainText("JavaScript");
		// Its caption counts from when it was published, not when it was sent.
		await expect(card).toContainText("released 2 hours ago");
		await expect(turns(page).first()).toContainText("code");
		await page.waitForTimeout(4_000);
		await expect(turns(page)).toHaveCount(1);
	});

	test("a workout saved over a release showing: the workout posts below it", async ({ page }) => {
		await stream(page, null);
		const push = await moments(page, [RELEASE]);
		await page.goto("/");
		await expect(log(page).getByRole("figure", { name: "GitHub · new release" })).toBeVisible({ timeout: 15_000 });
		push([LIFT]);
		await expect(log(page).getByRole("figure", { name: "gym · today" })).toBeVisible({ timeout: 10_000 });
		await expect(turns(page)).toHaveCount(2);
	});

	test("music waits behind a workout: only the workout posts", async ({ page }) => {
		await stream(page, {});
		await moments(page, [LIFT]);
		await page.goto("/");
		await expect(log(page).getByRole("figure", { name: "gym · today" })).toBeVisible({ timeout: 15_000 });
		await page.waitForTimeout(4_000);
		await expect(turns(page)).toHaveCount(1);
	});

	test("posts the playing track once, with no question, after a few quiet seconds", async ({ page }) => {
		await stream(page, {});
		await moments(page);
		await page.goto("/");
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

	test("a card layer that fails when the music watch opens: the watch starts when the layer comes in later", async ({ page }) => {
		let opened = 0;
		await page.route(`${SSE}**`, () => void opened++);
		let blocked = 0;
		let block = true;
		await page.route(/\/_astro\/chat-cards\.[\w-]+\.js$/, (route) => (block ? (blocked++, route.abort()) : route.continue()));
		const push = await moments(page);
		await page.goto("/");
		// The watch opens (FIRST_MS) and its layer import fails.
		await expect.poll(() => blocked).toBeGreaterThan(0);
		await page.waitForTimeout(2_000);
		expect(opened).toBe(0);
		block = false;
		// A pushed card's draw tries the layer again; the watch takes it.
		push([LIFT]);
		await expect.poll(() => opened, { timeout: 10_000 }).toBe(1);
	});

	test("posts nothing while nothing is playing", async ({ page }) => {
		await stream(page, { playing: false });
		await moments(page);
		await page.goto("/");
		await page.waitForTimeout(6_000);
		await expect(turns(page)).toHaveCount(0);
	});
});
