import { test, expect, type Page } from "./fixtures/test";
import data from "../src/data/sites.json" with { type: "json" };

/**
 * WEBOGRAPHY (/txt/webography/) — every site, one line each
 * (src/components/SiteIndex.astro, data in src/data/sites.json), in the
 * ordinary post template: the MDX is the one SiteIndex.
 *
 *  1. Every site is a row, newest year first; the year prints once per year.
 *  2. Each row links its domain (no www.), off-site in a new tab.
 *  3. The details card, the post template's own: Started May 12, 2016 (the
 *     post's `started`) and Updated Jun 1, 2026 (`modified`). The list is
 *     the whole post: no section head, spanning the row.
 *  4. The dot names the company: a bubble on hover and on keyboard focus,
 *     and the dot's accessible description either way. Both themes.
 *  5. A click on a row (not its link or dot) opens its blurb; a row with no
 *     description has nothing to open.
 *  6. A phone sets it as a ledger: the year a divider, every blurb shown,
 *     the whole row opening its site, and no sideways scroll.
 */
const URL = "/txt/webography/";
const ROW = "[data-site-index] [data-site]";

const domainOf = (url: string) => new globalThis.URL(url).hostname.replace(/^www\./, "");

const bubbleShown = (page: Page, n: number) =>
	page
		.locator(`${ROW} [role="tooltip"]`)
		.nth(n)
		.evaluate((el) => getComputedStyle(el).visibility === "visible" && getComputedStyle(el).opacity === "1");

test.describe("/txt/webography/", () => {
	test.use({ viewport: { width: 1440, height: 900 } });

	test("every site is a row, newest first, each linking its domain", async ({ page }) => {
		await page.goto(URL);
		await expect(page.getByRole("article").getByRole("heading", { level: 1 })).toHaveText("Webography");

		const rows = page.locator(ROW);
		await expect(rows).toHaveCount(data.sites.length);
		expect(data.sites.length).toBe(52);

		const years = await page.locator("[data-site-index] .site-index__when").allTextContents();
		expect(years[0]).toBe("2026");
		expect(years.at(-1)).toBe("2016");
		expect(years).toEqual([...new Set(years)]);

		const links = rows.locator("a");
		const hrefs = await links.evaluateAll((as) => as.map((a) => a.getAttribute("href")));
		expect(hrefs).toEqual(data.sites.map((s) => s.url));
		const domains = await links.evaluateAll((as) => as.map((a) => a.firstChild!.textContent!.trim()));
		expect(domains).toEqual(data.sites.map((s) => domainOf(s.url)));
		expect(domains.some((d) => d.startsWith("www."))).toBe(false);
		await expect(links.first()).toHaveAttribute("target", "_blank");
		await expect(links.first()).toHaveAttribute("rel", "noreferrer");
	});

	test("the details card reads Started / Updated; no Intro head, and the list spans the row", async ({ page }) => {
		await page.goto(URL);
		const card = page.locator("[data-post-strip]");
		const labels = await card.locator(".ds-stat__label").allTextContents();
		expect(labels.map((l) => l.trim())).toEqual(["Started", "Updated", "Topic", "Length"]);
		await expect(card.locator('time[datetime="2016-05-12"]')).toHaveText("May 12, 2016");
		await expect(card.locator('time[datetime="2026-06-01"]')).toHaveText("Jun 1, 2026");

		await expect(page.locator(".ds-prose-section__head")).toHaveCount(0);
		const article = (await page.locator("article[data-post]").boundingBox())!;
		const list = (await page.locator("[data-site-index]").boundingBox())!;
		expect(Math.abs(list.x - article.x)).toBeLessThanOrEqual(1);
		expect(Math.abs(list.width - article.width)).toBeLessThanOrEqual(1);
	});

	for (const theme of ["light", "dark"] as const) {
		test(`${theme}: the dot names the company on hover and on focus`, async ({ page }) => {
			await page.addInitScript((t) => localStorage.setItem("theme", t), theme);
			await page.goto(URL);
			await expect(page.locator("html")).toHaveAttribute("data-theme", theme);

			const tip = page.locator(`${ROW} .site-index__tip .ds-tooltip__trigger`).first();
			await expect(tip).toHaveAccessibleDescription(data.sites[0].company);
			expect(await bubbleShown(page, 0)).toBe(false);

			await tip.hover();
			await expect.poll(() => bubbleShown(page, 0)).toBe(true);
			await expect(page.locator(`${ROW} [role="tooltip"]`).first()).toHaveText(data.sites[0].company);

			await page.mouse.move(0, 0);
			await expect.poll(() => bubbleShown(page, 0)).toBe(false);

			// Keyboard: the dot is a tab stop (after the row's button) and shows
			// the same bubble.
			const second = page.locator(`${ROW} .site-index__tip .ds-tooltip__trigger`).nth(1);
			await page.locator(`${ROW} [data-site-toggle]`).nth(1).focus();
			await page.keyboard.press("Tab");
			await expect(second).toBeFocused();
			await expect.poll(() => bubbleShown(page, 1)).toBe(true);

			// The dot is a colour, not the text ink.
			const dot = await page
				.locator(`${ROW} .site-index__dot`)
				.first()
				.evaluate((el) => getComputedStyle(el, "::before").backgroundColor);
			expect(dot).not.toBe("rgba(0, 0, 0, 0)");
		});
	}

	test("a click on a row opens its blurb; the link and the dot do not", async ({ page, context }) => {
		await page.goto(URL);
		const withDesc = data.sites.filter((s) => s.desc);
		await expect(page.locator(`${ROW} [data-site-toggle]`)).toHaveCount(withDesc.length);
		const emptyRow = data.sites.findIndex((s) => !s.desc);
		await expect(page.locator(ROW).nth(emptyRow).locator("[data-site-toggle], .site-index__blurb")).toHaveCount(0);

		const row = page.locator(ROW).first();
		const toggle = row.locator("[data-site-toggle]");
		const blurb = row.locator(".site-index__blurb");
		await expect(toggle).toHaveAttribute("aria-expanded", "false");
		await expect(blurb).toBeHidden();

		// The title's text is under the row's button: a click there opens it
		// (forced: Playwright sees the button over the text, which is the point).
		const title = row.locator(".site-index__title");
		await title.click({ force: true });
		await expect(toggle).toHaveAttribute("aria-expanded", "true");
		await expect(blurb).toBeVisible();
		await expect(blurb).toHaveText(data.sites[0].desc);
		await title.click({ force: true });
		await expect(blurb).toBeHidden();

		// The dot shows its bubble and leaves the row shut.
		await row.locator(".ds-tooltip__trigger").click();
		await expect.poll(() => bubbleShown(page, 0)).toBe(true);
		await expect(toggle).toHaveAttribute("aria-expanded", "false");

		// The link opens its site in a new tab and leaves the row shut.
		await context.route(data.sites[0].url, (r) => r.fulfill({ body: "ok" }));
		const [popup] = await Promise.all([context.waitForEvent("page"), row.locator("a").click()]);
		expect(popup.url()).toBe(data.sites[0].url);
		await popup.close();
		await expect(toggle).toHaveAttribute("aria-expanded", "false");

		// Keyboard: the row's button toggles on Enter and Space.
		await toggle.focus();
		await page.keyboard.press("Enter");
		await expect(blurb).toBeVisible();
		await page.keyboard.press("Space");
		await expect(blurb).toBeHidden();
	});

	test("desktop: the domain sits on its title's line, and no title is cut", async ({ page }) => {
		await page.goto(URL);
		const rows = await page.locator(ROW).evaluateAll((rows) =>
			rows.map((r) => {
				const t = r.querySelector<HTMLElement>(".site-index__title")!;
				const a = r.querySelector("a")!.getBoundingClientRect();
				return { cut: t.scrollWidth > t.clientWidth, sameLine: Math.abs(a.top - t.getBoundingClientRect().top) < 4 };
			}),
		);
		expect(rows.every((r) => r.sameLine)).toBe(true);
		expect(rows.filter((r) => r.cut).length).toBe(0);
	});

	test("a phone: a ledger — every blurb shown, the row opens its site, no sideways scroll", async ({ page, context }) => {
		await page.setViewportSize({ width: 375, height: 800 });
		await page.goto(URL);

		// No toggles on a phone: every blurb is already open.
		await expect(page.locator(`${ROW} [data-site-toggle]`).first()).toBeHidden();
		const withDesc = data.sites.filter((s) => s.desc).length;
		const shown = await page
			.locator(`${ROW} .site-index__blurb`)
			.evaluateAll((ps) => ps.filter((p) => getComputedStyle(p).display !== "none").length);
		expect(shown).toBe(withDesc);

		// The year is a divider over its rows, which take the full width.
		const list = (await page.locator("[data-site-index]").boundingBox())!;
		const when = (await page.locator("[data-site-index] .site-index__when").first().boundingBox())!;
		const firstRow = (await page.locator(ROW).first().boundingBox())!;
		expect(firstRow.y).toBeGreaterThanOrEqual(when.y + when.height - 1);
		expect(Math.abs(firstRow.x - list.x)).toBeLessThanOrEqual(1);

		const overflow = await page.evaluate(
			() => document.documentElement.scrollWidth - document.documentElement.clientWidth,
		);
		expect(overflow).toBeLessThanOrEqual(0);

		// The title, then the blurb, then the company · domain footnote.
		const rows = await page.locator(ROW).evaluateAll((rows) =>
			rows.map((r) => {
				const t = r.querySelector(".site-index__title")!.getBoundingClientRect();
				const a = r.querySelector("a")!;
				const b = r.querySelector(".site-index__blurb")?.getBoundingClientRect();
				const top = a.getBoundingClientRect().top;
				return { below: top >= t.bottom - 1 && (!b || top >= b.bottom - 1), cut: a.scrollWidth > a.clientWidth };
			}),
		);
		expect(rows.every((r) => r.below)).toBe(true);
		expect(rows.some((r) => r.cut)).toBe(false);

		// A tap on the title opens the site in a new tab: the link lies over
		// the row (forced: Playwright sees the link over the text, which is the
		// point), and is what the tap at the title's spot hits.
		const title = page.locator(`${ROW} .site-index__title`).first();
		const hit = await title.evaluate((t) => {
			const r = t.getBoundingClientRect();
			return document.elementFromPoint(r.x + 4, r.y + r.height / 2)?.closest("a")?.getAttribute("href");
		});
		expect(hit).toBe(data.sites[0].url);
		await context.route(data.sites[0].url, (r) => r.fulfill({ body: "ok" }));
		const [popup] = await Promise.all([context.waitForEvent("page"), title.click({ force: true })]);
		expect(popup.url()).toBe(data.sites[0].url);
	});
});
