import { test, expect } from "./fixtures/test";
import type { Locator, Page } from "@playwright/test";

/**
 * THE BAY WHEELS CARD. A tuner dial drawn at build time at its final
 * reading: the lifetime miles at the split on the band, the month's mph on
 * the speed ring, an odometer pill. The script only adds the entrance (the
 * dial wound up from 0 as the page first shows the card), which must always
 * land on that same final state, and never run under reduced motion.
 */

const card = (page: Page) => page.locator('[data-widget="bike-stats"]');

/** The odometer as it reads: each wheel's digit, from its column's offset. */
const odometer = (el: Locator) =>
	el.locator("[data-bw-wheel] > span").evaluateAll((cols) =>
		cols
			.map((c) => {
				const em = -parseFloat((c as HTMLElement).style.transform.replace(/[^\d.-]/g, "")) / 1.2;
				return String(Math.round(em) % 10);
			})
			.join(""),
	);
/** The final reading, from the card's own data and name. */
const finalMiles = (el: Locator) =>
	el.locator("[data-bw-data]").evaluate((s) => (JSON.parse(s.textContent!) as { miles: number }).miles);
/** The activated ticks showing: one long or short per scale. */
const activated = (el: Locator) =>
	el
		.locator('[data-bw-turn^="act"]')
		.evaluateAll((ss) =>
			ss
				.filter((s) => getComputedStyle(s).opacity !== "0")
				.map((s) => `${s.getAttribute("data-bw-turn")}:${s.hasAttribute("data-bw-long") ? "long" : "short"}`),
		);

const settled = async (page: Page) => {
	await page.goto("/");
	const el = card(page);
	await el.scrollIntoViewIfNeeded();
	await expect(el).toHaveAttribute("data-reveal-state", "in", { timeout: 10_000 });
	return el;
};

test("the final reading: the odometer, one activated tick a scale, a named image", async ({ page }) => {
	const el = await settled(page);
	const miles = await finalMiles(el);
	const digits = String(Math.round(miles * 10)).padStart(6, "0");
	await expect.poll(() => odometer(el), { timeout: 8000 }).toBe(digits);
	await expect.poll(() => activated(el)).toEqual([
		expect.stringMatching(/^actS:(long|short)$/),
		`actM:${Math.round(miles / 100) % 5 === 0 ? "long" : "short"}`,
	]);
	const body = el.locator("[data-bw-body]");
	await expect(body).toHaveAttribute("role", "img");
	await expect(body).toHaveAttribute(
		"aria-label",
		new RegExp(`^Bay Wheels: ${miles.toFixed(1)} miles ridden; \\d+\\.\\d mph average over the latest month ridden, \\d+\\.\\d lifetime$`),
	);
	// The header is the title alone: no mode toggle, no flip.
	await expect(el.locator("button, [role=button]")).toHaveCount(0);
});

test("the entrance: wound back while held, then run up once to the same final reading", async ({ page }) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto("/");
	const el = card(page);
	await expect(el).toHaveAttribute("data-widget-state", "mounted", { timeout: 10_000 });
	// Mounted ahead of its reveal: wound back to 0, out of sight.
	await expect(el).toHaveAttribute("data-reveal-state", "pending");
	expect(await odometer(el)).toBe("000000");
	const miles = await finalMiles(el);
	await el.scrollIntoViewIfNeeded();
	const seen = new Set<string>();
	const final = String(Math.round(miles * 10)).padStart(6, "0");
	for (let i = 0; i < 80; i++) {
		const now = await odometer(el);
		seen.add(now);
		if (now === final && i > 2) break;
		await page.waitForTimeout(60);
	}
	expect(seen.size).toBeGreaterThan(5); // it ran up
	await expect.poll(() => odometer(el), { timeout: 8000 }).toBe(final);
	// Once: scrolled away and back, it stays.
	await page.evaluate(() => scrollTo(0, 0));
	await el.scrollIntoViewIfNeeded();
	await page.waitForTimeout(400);
	expect(await odometer(el)).toBe(final);
});

test("under reduced motion there is no entrance: the final reading from the start", async ({ page }) => {
	await page.emulateMedia({ reducedMotion: "reduce" });
	await page.goto("/");
	const el = card(page);
	await expect(el).toHaveAttribute("data-widget-state", "mounted", { timeout: 10_000 });
	const final = String(Math.round((await finalMiles(el)) * 10)).padStart(6, "0");
	expect(await odometer(el)).toBe(final);
});

test.describe("without JavaScript", () => {
	test.use({ javaScriptEnabled: false });
	test("the final reading is the page", async ({ page }) => {
		await page.goto("/");
		const el = card(page);
		const final = String(Math.round((await finalMiles(el)) * 10)).padStart(6, "0");
		expect(await odometer(el)).toBe(final);
		expect(await activated(el)).toHaveLength(2);
	});
});

for (const [theme, violet, track] of [
	["light", "rgb(111, 99, 201)", "rgb(217, 212, 245)"],
	["dark", "rgb(149, 139, 224)", "rgb(201, 194, 242)"],
] as const) {
	test(`${theme}: the band in the Bay Wheels violet over its pale track, and the theme's bike`, async ({ page }) => {
		await page.addInitScript((t) => localStorage.setItem("theme", t), theme);
		const el = await settled(page);
		await expect(el.locator("[data-bw-dial] .lit")).toHaveCSS("fill", violet);
		await expect(el.locator("[data-bw-dial] .track")).toHaveCSS("fill", track);
		await expect(el.locator(`.wx-bw-img--${theme}`)).toBeVisible();
		await expect(el.locator(`.wx-bw-img--${theme === "light" ? "dark" : "light"}`)).toBeHidden();
	});
}
