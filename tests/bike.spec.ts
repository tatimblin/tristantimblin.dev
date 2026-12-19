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

/** An odometer as it reads: each wheel's digit, from its column's offset
 *  (the miles', or with `which` the speed's). */
const odometer = (el: Locator, which = "[data-bw-wheel]") =>
	el.locator(`${which} > span`).evaluateAll((cols) =>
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
	await page.goto("/2026/");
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
	// The speed readout under the pill: the month's mph, as the name gives it.
	const name = (await body.getAttribute("aria-label"))!;
	const mph = name.match(/; (\d+\.\d) mph/)![1]!;
	await expect.poll(() => odometer(el, "[data-bw-speed]")).toBe(mph.replace(".", "").padStart(3, "0"));
	await expect(el.locator(".wx-bw-speed")).toContainText("MPH");
	// No ◀ at the split.
	await expect(el.locator("[data-bw-dial] .arrow")).toHaveCount(0);
	await expect(body).toHaveAttribute(
		"aria-label",
		new RegExp(`^Bay Wheels: ${miles.toFixed(1)} miles ridden; \\d+\\.\\d mph average over the latest month ridden, \\d+\\.\\d lifetime$`),
	);
});

test("the entrance: wound back while held, then run up once to the same final reading", async ({ page }) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto("/2026/");
	const el = card(page);
	await expect(el).toHaveAttribute("data-widget-state", "mounted", { timeout: 10_000 });
	// Mounted ahead of its reveal: wound back to 0, out of sight.
	await expect(el).toHaveAttribute("data-reveal-state", "pending");
	expect(await odometer(el)).toBe("000000");
	expect(await odometer(el, "[data-bw-speed]")).toBe("000"); // the speed warms up from 0 too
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
	await page.goto("/2026/");
	const el = card(page);
	await expect(el).toHaveAttribute("data-widget-state", "mounted", { timeout: 10_000 });
	const final = String(Math.round((await finalMiles(el)) * 10)).padStart(6, "0");
	expect(await odometer(el)).toBe(final);
});

test.describe("without JavaScript", () => {
	test.use({ javaScriptEnabled: false });
	test("the final reading is the page", async ({ page }) => {
		await page.goto("/2026/");
		const el = card(page);
		const final = String(Math.round((await finalMiles(el)) * 10)).padStart(6, "0");
		expect(await odometer(el)).toBe(final);
		expect(await activated(el)).toHaveLength(2);
	});
});

test("the fit: the band runs off the top and bottom, and the ghost circle crosses both inside the right edge", async ({ page }) => {
	for (const width of [1440, 768, 390]) {
		await page.setViewportSize({ width, height: 900 });
		const el = await settled(page);
		const r = await el.locator("[data-bw-body]").evaluate((body) => {
			const b = body.getBoundingClientRect();
			// The ghost circle, from its own attributes and the dial's box (the
			// layer it is on is turned about its centre, so its own box is not it).
			const ghost = body.querySelector<SVGCircleElement>("[data-bw-dial] .ghost")!;
			const d = body.querySelector("[data-bw-dial]")!.getBoundingClientRect();
			const k = d.width / 208;
			const rb = Number(ghost.getAttribute("r")) * k;
			const cx = d.left + Number(ghost.getAttribute("cx")) * k - b.left;
			const half = b.height / 2;
			return { rb, half, cross: cx + Math.sqrt(Math.max(0, rb * rb - half * half)), width: b.width };
		});
		expect(r.rb, `${width}: the band's inner edge clears the top and bottom`).toBeGreaterThan(r.half);
		expect(r.cross, `${width}: the ghost arc crosses the edges inside the right edge`).toBeLessThan(r.width - 8);
	}
});

test("the odometer pill is sized with the dial: larger on the two-column grid's card than on a desktop's", async ({ page }) => {
	const sizes: number[] = [];
	for (const width of [1440, 768]) {
		await page.setViewportSize({ width, height: 900 });
		const el = await settled(page);
		sizes.push(await el.locator(".wx-bw-pill").evaluate((p) => parseFloat(getComputedStyle(p).fontSize)));
	}
	expect(sizes[1], "the grid's card is larger").toBeGreaterThan(sizes[0]! + 1);
	for (const size of sizes) expect(size, "legible").toBeGreaterThanOrEqual(14);
});

// Light only: the homepage widgets keep their light palette (out of the site
// theme's scope), and a saved "dark" is no longer a theme.
for (const theme of ["light"] as const) {
	test(`${theme}: the band in the Bay Wheels violet over its pale track, cylinder-shaded, and the bike blended in`, async ({ page }) => {
		await page.addInitScript((t) => localStorage.setItem("theme", t), theme);
		const el = await settled(page);
		// Each part filled with its own cylinder gradient, whose middle stop is
		// the colour itself (--baywheels, --baywheels-track), lighter in, deeper out.
		await expect(el.locator("[data-bw-dial] .lit")).toHaveCSS("fill", /url\("?#wx-bw-cyl-lit"?\)/);
		await expect(el.locator("[data-bw-dial] .track")).toHaveCSS("fill", /url\("?#wx-bw-cyl-track"?\)/);
		for (const [id, name] of [
			["wx-bw-cyl-lit", "--baywheels"],
			["wx-bw-cyl-track", "--baywheels-track"],
		] as const) {
			// Each stop's colour as the browser paints it (a mix may compute to
			// oklab(), so it is read back off a canvas), and its luminance; and
			// the token's, painted the same way.
			const { stops, colour } = await el.locator(`#${id}`).evaluate((g, name) => {
				const paint = (css: string) => {
					const c = document.createElement("canvas").getContext("2d")!;
					c.fillStyle = css;
					c.fillRect(0, 0, 1, 1);
					const [r, g, b] = c.getImageData(0, 0, 1, 1).data;
					return { rgb: `rgb(${r}, ${g}, ${b})`, lum: 0.2126 * r! + 0.7152 * g! + 0.0722 * b! };
				};
				const probe = document.createElement("span");
				probe.style.color = `var(${name})`;
				g.closest("[data-widget]")!.append(probe);
				const colour = paint(getComputedStyle(probe).color).rgb;
				probe.remove();
				return { stops: [...g.querySelectorAll("stop")].map((s) => paint(getComputedStyle(s).stopColor)), colour };
			}, name);
			expect(stops).toHaveLength(3);
			expect(stops[1]!.rgb, `${id}: the middle stop is ${name}`).toBe(colour);
			expect(stops[0]!.lum, `${id}: lighter at the inner edge`).toBeGreaterThan(stops[1]!.lum);
			expect(stops[2]!.lum, `${id}: deeper at the outer edge`).toBeLessThan(stops[1]!.lum);
		}
		// The bike photo, its white blended away: multiplied in light,
		// inverted and screened in dark.
		const img = el.locator(".wx-bw-img");
		await expect(img).toBeVisible();
		await expect(img).toHaveCSS("mix-blend-mode", theme === "light" ? "multiply" : "screen");
		await expect(img).toHaveCSS("filter", theme === "light" ? "none" : "invert(1)");
	});
}
