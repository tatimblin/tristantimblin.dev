import { test, expect } from "./fixtures/test";
import { token } from "./fixtures/tokens";

/**
 * THE DS TOOLTIP, on the catalogue's Tooltip section: hidden at rest, shown
 * under the pointer and on keyboard focus, and the label is the trigger's
 * accessible description either way. And Webography's --company-* dots,
 * each its own token, per theme (theme/design-system/src/tokens/themes/).
 */

/** Each demo dot's label and its --company-* token. */
const COMPANIES = {
	Personal: "--company-personal",
	Yext: "--company-yext",
	Cohere: "--company-cohere",
	"Drexel University": "--company-drexel",
} as const;

test("shows on hover and on keyboard focus, and describes its trigger", async ({ page }) => {
	await page.goto("/design-system/");
	const tip = page.locator("[data-tooltip-demo] .ds-tooltip").first();
	const trigger = tip.locator(".ds-tooltip__trigger");
	const bubble = tip.getByRole("tooltip");

	await expect(bubble).toBeHidden();
	await expect(trigger).toHaveAccessibleDescription("Personal");

	await trigger.hover();
	await expect(bubble).toBeVisible();
	await expect(bubble).toHaveText("Personal");

	await page.mouse.move(0, 0);
	await expect(bubble).toBeHidden();

	// Keyboard: focus the previous control, then Tab onto the trigger.
	await trigger.focus();
	await page.keyboard.press("Shift+Tab");
	await page.keyboard.press("Tab");
	await expect(trigger).toBeFocused();
	await expect(bubble).toBeVisible();
});

test("ids are unique on the page", async ({ page }) => {
	await page.goto("/design-system/");
	const ids = await page.locator(".ds-tooltip__bubble").evaluateAll((els) => els.map((el) => el.id));
	expect(ids.length).toBeGreaterThan(1);
	expect(new Set(ids).size).toBe(ids.length);
});

test("the company colours: each dot its own token, four distinct colours, re-resolved per theme", async ({ page }) => {
	await page.goto("/design-system/");
	const seen: Record<string, string[]> = {};
	for (const theme of ["light", "dark"] as const) {
		await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
		seen[theme] = [];
		for (const [label, name] of Object.entries(COMPANIES)) {
			// The bubble is hidden at rest, so out of the a11y tree: match it by text.
			const bubble = page.locator(".ds-tooltip__bubble").getByText(label, { exact: true });
			const dot = page.locator("[data-tooltip-demo] .ds-tooltip", { has: bubble }).locator(".ds-demo__dot");
			const colour = await token(page.locator("body"), name, "background-color");
			expect(colour, `${theme}: ${name} resolves`).not.toMatch(/^(|rgba\(0, 0, 0, 0\))$/);
			await expect(dot).toHaveCSS("background-color", colour);
			seen[theme].push(colour);
		}
		expect(new Set(seen[theme]).size, `${theme}: four companies, four colours`).toBe(4);
	}
	expect(seen.dark, "the dark theme has its own").not.toEqual(seen.light);
});
