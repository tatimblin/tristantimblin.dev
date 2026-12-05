import { test, expect } from "./fixtures/test";
import type { Locator, Page } from "@playwright/test";
import { centre, spiral, VIEW_W } from "../src/widgets/github/shared";

/**
 * THE GITHUB CARD. A year of days as a hex spiral round today, coloured by
 * each day's leading language; one label (the streak at rest); the upstream
 * PR days ringed, as links, the card's only tab stops. Hovering a day (a tap
 * on touch) names it in the label; on a fine pointer the comb drifts toward
 * the pointer as one layer. The data is the committed github.json, so counts
 * and indexes are read off the page, not assumed.
 */

const card = (page: Page) => page.locator('[data-widget="github"]');

/** GitHub itself, for the PR links a test opens: answered locally. */
const stubGithub = (page: Page) =>
	page.context().route("https://github.com/**", (route) => route.fulfill({ body: "stub", contentType: "text/plain" }));

const open = async (page: Page) => {
	await stubGithub(page);
	await page.goto("/");
	const el = card(page);
	await el.scrollIntoViewIfNeeded();
	await expect(el).toHaveAttribute("data-widget-state", "mounted", { timeout: 10_000 });
	// Its entrance moves it: measure once it has landed.
	await expect(el).toHaveAttribute("data-reveal-state", "in");
	await el.evaluate((e) => Promise.all(e.getAnimations({ subtree: true }).map((a) => a.finished)));
	// And its own entrance, the replay, has ended.
	await expect(el).not.toHaveClass(/is-replaying/, { timeout: 5000 });
	return el;
};

const labelText = async (el: Locator) =>
	((await el.locator("[data-gh-label]").innerText()) ?? "").replace(/\s+/g, " ").trim();

/** A spiral index's centre on screen: through the comb's box, which
 *  includes its current drift. */
const cellPoint = async (el: Locator, i: number) => {
	const box = (await el.locator("[data-gh-layer]").boundingBox())!;
	const k = box.width / VIEW_W;
	const [q, r] = spiral(i + 1)[i]!;
	const [x, y] = centre(q, r);
	return { x: box.x + x * k, y: box.y + y * k };
};

/** The client's JSON: per spiral index, the leading language's index or -1/-2. */
const clientData = (el: Locator) =>
	el.locator("[data-gh-data]").evaluate((s) => JSON.parse(s.textContent!) as { langs: string[]; days: number[] });

/** A day with a language, not a link, clear of the label: from ring 2 out. */
const plainDay = async (el: Locator) => {
	const data = await clientData(el);
	const links = await el.locator("a[data-i]").evaluateAll((as) => as.map((a) => Number((a as HTMLElement).dataset.i)));
	const i = data.days.findIndex((k, i) => i >= 7 && i < 19 && k >= 0 && !links.includes(i));
	return { i, lang: data.langs[data.days[i]!]! };
};

test.describe("desktop", () => {
	test.use({ viewport: { width: 1440, height: 900 } });

	test("rest: the streak and the main language, nothing else", async ({ page }) => {
		const el = await open(page);
		await expect(el.locator("[data-gh-rest]")).toBeVisible();
		expect(await labelText(el)).toMatch(/^\d[\d,]* day streak [A-Za-z#+]+$/i);
		expect(await el.locator("a[data-i]").count()).toBeGreaterThan(0);
		await expect(el.locator("[data-gh-rest] svg")).toHaveCount(0);
		// The old flip face is gone: no tile grid, no toggle.
		await expect(el.locator(".ds-tile, [data-gh-flip], button")).toHaveCount(0);
	});

	test("upstream days are links to their PRs, in a new tab, named in full, and the only tab stops", async ({
		page,
		browserName,
	}) => {
		const el = await open(page);
		const links = await el.locator("a[data-i]").evaluateAll((as) =>
			as.map((a) => ({
				href: a.getAttribute("href"),
				target: a.getAttribute("target"),
				rel: a.getAttribute("rel"),
				name: a.getAttribute("aria-label"),
			})),
		);
		for (const l of links) {
			expect(l.href).toMatch(/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/);
			expect(l.target).toBe("_blank");
			expect(l.rel).toBe("noopener");
			expect(l.name).toMatch(/^[\w.-]+\/[\w.-]+ pull request #\d+, opened [A-Z][a-z]{2} \d+/);
		}
		// From the handle, Tab walks the rings (newest first), then leaves the card.
		// (WebKit leaves links out of the tab order unless the visitor opts in.)
		test.skip(browserName === "webkit", "Safari tabs to links only with Option-Tab");
		await el.locator('a[href^="https://github.com/"]:not([data-i])').first().focus();
		const order: (string | null)[] = [];
		for (let k = 0; k <= links.length; k++) {
			await page.keyboard.press("Tab");
			order.push(
				await page.evaluate(() => {
					const a = document.activeElement!;
					return a.closest('[data-widget="github"]') ? a.getAttribute("aria-label") : null;
				}),
			);
		}
		expect(order).toEqual([...links.map((l) => l.name), null]);
	});

	test("focusing a PR day shows its repo in the label", async ({ page }) => {
		const el = await open(page);
		const ring = el.locator("a[data-i]").first();
		await ring.focus();
		const repo = await ring.getAttribute("data-repo");
		expect(await labelText(el)).toContain(repo!);
	});

	test("hover names a day and outlines it; leaving goes back to rest", async ({ page }) => {
		const el = await open(page);
		const { i, lang } = await plainDay(el);
		for (let k = 0; k < 3; k++) {
			const p = await cellPoint(el, i);
			await page.mouse.move(p.x, p.y, { steps: 4 });
			await page.waitForTimeout(400); // the drift settles
		}
		expect(await labelText(el)).toBe(lang); // the language alone: no date
		await expect(el.locator("[data-gh-hov]")).not.toHaveAttribute("d", "");
		await page.mouse.move(5, 5);
		await expect(el.locator("[data-gh-rest]")).toBeVisible();
		await expect(el.locator("[data-gh-hov]")).toHaveAttribute("d", "");
	});

	test("a day with no commit language leaves the label at rest", async ({ page }) => {
		const el = await open(page);
		const data = await clientData(el);
		const links = await el.locator("a[data-i]").evaluateAll((as) => as.map((a) => Number((a as HTMLElement).dataset.i)));
		const i = data.days.findIndex((k, i) => i >= 7 && i < 37 && k < 0 && !links.includes(i));
		test.skip(i < 0, "no such day near today in this data");
		for (let k = 0; k < 3; k++) {
			const p = await cellPoint(el, i);
			await page.mouse.move(p.x, p.y, { steps: 4 });
			await page.waitForTimeout(400);
		}
		await expect(el.locator("[data-gh-rest]")).toBeVisible();
		await expect(el.locator("[data-gh-day]")).toBeHidden();
	});

	test("hovering a PR day names its repo, grows its icon, and a click opens it", async ({ page }) => {
		const el = await open(page);
		const ring = el.locator("a[data-i]").first();
		const i = Number(await ring.getAttribute("data-i"));
		for (let k = 0; k < 3; k++) {
			const p = await cellPoint(el, i);
			await page.mouse.move(p.x, p.y, { steps: 4 });
			await page.waitForTimeout(400);
		}
		expect(await labelText(el)).toBe(await ring.getAttribute("data-repo")); // the repo alone
		// The PR icon in the label, and the hex's own icon grows; no ring.
		await expect(el.locator("[data-gh-day] .wx-gh-pr")).toBeVisible();
		await expect(ring).toHaveClass(/is-on/);
		await expect(ring.locator(".wx-gh-ring")).toHaveCount(0);
		await expect
			.poll(() => ring.locator(".wx-gh-glyph").evaluate((g) => new DOMMatrix(getComputedStyle(g).transform).a))
			.toBeGreaterThan(1.2);
		const p = await cellPoint(el, i);
		const [popup] = await Promise.all([page.waitForEvent("popup"), page.mouse.click(p.x, p.y)]);
		expect(popup.url()).toBe(await ring.getAttribute("href"));
		await popup.close();
	});

	test("the comb drifts toward the pointer as one layer, up to 6px, and eases home", async ({ page }) => {
		const el = await open(page);
		const layer = el.locator("[data-gh-layer]");
		// The label's corner, against the body's.
		const at = () =>
			el.locator("[data-gh-label]").evaluate((l) => {
				const a = l.getBoundingClientRect();
				const b = l.parentElement!.getBoundingClientRect();
				return [a.left - b.left, a.top - b.top];
			});
		const label = await at();
		const box = (await el.boundingBox())!;
		await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
		await page.mouse.move(box.x + box.width * 0.98, box.y + box.height * 0.98, { steps: 8 });
		await expect
			.poll(() => layer.evaluate((s) => new DOMMatrix(getComputedStyle(s).transform).e))
			.toBeGreaterThan(5);
		const m = await layer.evaluate((s) => new DOMMatrix(getComputedStyle(s).transform));
		expect(m.e).toBeLessThanOrEqual(6);
		expect(m.f).toBeLessThanOrEqual(6);
		await expect(el).toHaveClass(/is-hot/);
		expect(await at()).toEqual(label); // the label never moves
		await page.mouse.move(2, 2);
		await expect.poll(() => layer.evaluate((s) => s.style.transform)).toBe("");
		await expect(el).not.toHaveClass(/is-hot/, { timeout: 3000 });
	});

	test("no drift under reduced motion", async ({ page }) => {
		await page.emulateMedia({ reducedMotion: "reduce" });
		const el = await open(page);
		const box = (await el.boundingBox())!;
		await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
		await page.mouse.move(box.x + box.width * 0.98, box.y + box.height * 0.98, { steps: 8 });
		await page.waitForTimeout(400);
		expect(await el.locator("[data-gh-layer]").evaluate((s) => s.style.transform)).toBe("");
	});

	test("the day fills take the card's colours in each theme", async ({ page }) => {
		for (const [theme, empty] of [
			["light", "rgb(241, 240, 236)"],
			["dark", "rgb(38, 37, 33)"],
		] as const) {
			await page.addInitScript((t) => localStorage.setItem("theme", t), theme);
			const el = await open(page);
			await expect(el.locator("path.fe").first()).toHaveCSS("fill", empty);
			// Each PR day's icon is the ink or the card, whichever stands out more
			// on its hex.
			for (const a of await el.locator("a[data-i]").all()) {
				const [fill, icon] = await a.evaluate((x) => [
					getComputedStyle(x.querySelector("path:nth-of-type(2)")!).fill,
					getComputedStyle(x.querySelector(".wx-gh-glyph")!).fill,
				]);
				const lum = (c: string) => {
					const v = c.match(/\d+/g)!.slice(0, 3).map((n) => {
						const s = Number(n) / 255;
						return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
					});
					return 0.2126 * v[0]! + 0.7152 * v[1]! + 0.0722 * v[2]!;
				};
				const ratio = (x: string, y: string) => (Math.max(lum(x), lum(y)) + 0.05) / (Math.min(lum(x), lum(y)) + 0.05);
				expect(ratio(fill, icon)).toBeGreaterThan(2.5);
			}
			// The main language's swatch is its own colour, not a grey.
			const sw = await el.locator("[data-gh-rest] .wx-gh-sw").evaluate((s) => getComputedStyle(s).backgroundColor);
			const [r, g, b] = sw.match(/\d+/g)!.map(Number);
			expect(Math.max(r!, g!, b!) - Math.min(r!, g!, b!)).toBeGreaterThan(30);
		}
	});
});

test.describe("the entrance", () => {
	test.use({ viewport: { width: 1440, height: 900 } });

	test("replays the last fortnight on a canvas as the card is shown, once, and lands on the real card", async ({ page }) => {
		await page.goto("/");
		const el = card(page);
		await expect(el).toHaveAttribute("data-widget-state", "mounted", { timeout: 10_000 });
		// Mounted ahead of its reveal: set up, the comb hidden under the canvas,
		// the streak a fortnight back.
		await expect(el).toHaveClass(/is-replaying/);
		await expect(el.locator("canvas.wx-gh-replay")).toHaveCount(1);
		const start = Number((await el.locator("[data-gh-streak]").textContent())!.replace(/,/g, "")) || 0;
		await el.scrollIntoViewIfNeeded();
		const seen = new Set<string>();
		while (await el.evaluate((e) => e.classList.contains("is-replaying"))) {
			seen.add((await el.locator("[data-gh-streak]").textContent())!);
			await page.waitForTimeout(30);
		}
		// It counted up, a step at a time, and ended on today.
		expect(seen.size).toBeGreaterThan(3);
		await expect(el.locator("canvas")).toHaveCount(0);
		await expect(el.locator("svg.wx-gh-layer")).toBeVisible();
		const streak = await el.locator("[data-gh-streak]").textContent();
		expect(Number(streak!.replace(/,/g, ""))).toBeGreaterThan(start);
		// Never again: scrolled away and back, it stays the real card.
		await page.evaluate(() => scrollTo(0, 0));
		await el.scrollIntoViewIfNeeded();
		await page.waitForTimeout(300);
		await expect(el).not.toHaveClass(/is-replaying/);
	});

	test("under reduced motion there is no replay", async ({ page }) => {
		await page.emulateMedia({ reducedMotion: "reduce" });
		await page.goto("/");
		const el = card(page);
		await expect(el).toHaveAttribute("data-widget-state", "mounted", { timeout: 10_000 });
		await el.scrollIntoViewIfNeeded();
		await page.waitForTimeout(300);
		await expect(el).not.toHaveClass(/is-replaying/);
		await expect(el.locator("canvas")).toHaveCount(0);
	});
});

test.describe("clear of the label", () => {
	for (const width of [390, 1440])
		test(`${width}px: every PR day's icon lies outside the label's halo`, async ({ page }) => {
			await page.setViewportSize({ width, height: 900 });
			const el = await open(page);
			const out = await el.evaluate((card) => {
				// The halo: the label's ::before, an ellipse on its box with these insets
				// (Github.astro), faded to a third by 84% of its radius.
				const l = card.querySelector("[data-gh-label]")!.getBoundingClientRect();
				const L = l.left - 0.55 * l.width;
				const R = l.right + 0.5 * l.width;
				const T = l.top - 0.75 * l.height;
				const B = l.bottom + 0.55 * l.height;
				const [cx, cy, ax, ay] = [(L + R) / 2, (T + B) / 2, (R - L) / 2, (B - T) / 2];
				return [...card.querySelectorAll(".wx-gh-up .wx-gh-glyph")].map((g) => {
					const r = g.getBoundingClientRect();
					const corners = [
						[r.left, r.top],
						[r.right, r.top],
						[r.left, r.bottom],
						[r.right, r.bottom],
					];
					return Math.min(...corners.map(([x, y]) => Math.hypot((x! - cx) / ax, (y! - cy) / ay)));
				});
			});
			expect(out.length).toBeGreaterThan(0);
			for (const r of out) expect(r).toBeGreaterThan(0.84);
		});
});

test.describe("during the entrance", () => {
	test.use({ viewport: { width: 1440, height: 900 } });

	test("the PR links stay in the tab order, and focusing one ends it", async ({ page, browserName }) => {
		await stubGithub(page);
		await page.goto("/");
		const el = card(page);
		await expect(el).toHaveAttribute("data-widget-state", "mounted", { timeout: 10_000 });
		await expect(el).toHaveClass(/is-replaying/);
		// WebKit leaves links out of the tab order unless the visitor opts in, so
		// there the link is focused directly.
		if (browserName === "webkit") await el.locator("a[data-i]").first().focus();
		else {
			await el.locator('a[href^="https://github.com/"]:not([data-i])').first().focus();
			await page.keyboard.press("Tab");
		}
		const focused = await page.evaluate(() => document.activeElement?.closest("a[data-i]") !== null);
		expect(focused).toBe(true);
		await expect(el).not.toHaveClass(/is-replaying/);
		await expect(el.locator("canvas")).toHaveCount(0);
	});

	test("a pointer that moved during it names the right day when it ends", async ({ page }) => {
		await page.goto("/");
		const el = card(page);
		await expect(el).toHaveAttribute("data-widget-state", "mounted", { timeout: 10_000 });
		await el.scrollIntoViewIfNeeded();
		await expect(el).toHaveAttribute("data-reveal-state", "in");
		const { i, lang } = await plainDay(el);
		// Chase the day while the card rises into place and the replay runs: the
		// card stays inert (no day named, no hex outlined) meanwhile.
		while (await el.evaluate((e) => e.classList.contains("is-replaying"))) {
			const p = await cellPoint(el, i);
			await page.mouse.move(p.x, p.y);
			// Read together: the entrance may end between two reads.
			const [still, d] = await el.evaluate((e) => [
				e.classList.contains("is-replaying"),
				e.querySelector("[data-gh-hov]")!.getAttribute("d"),
			]);
			if (still) expect(d).toBe("");
			await page.waitForTimeout(50);
		}
		// Ended with the pointer still: it is hit-tested afresh against the
		// card where it landed, and names the day under it, without a move.
		await expect.poll(() => labelText(el)).toBe(lang);
	});
});

test.describe("touch", () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

	test("the first tap on a PR day selects it and the label becomes its link; the second opens it", async ({ page }) => {
		const el = await open(page);
		const ring = el.locator("a[data-i]").first();
		const i = Number(await ring.getAttribute("data-i"));
		const p = await cellPoint(el, i);
		await page.touchscreen.tap(p.x, p.y);
		const label = el.locator("[data-gh-label]");
		await expect(label).toHaveAttribute("href", (await ring.getAttribute("href"))!);
		await expect(label).toHaveAttribute("target", "_blank");
		await expect(label).toHaveAttribute("rel", "noopener");
		await expect(label).toHaveAttribute("aria-label", (await ring.getAttribute("aria-label"))!);
		expect(page.url()).not.toContain("github.com");
		const lb = (await label.boundingBox())!;
		expect(lb.height).toBeGreaterThanOrEqual(24);
		const [popup] = await Promise.all([
			page.waitForEvent("popup"),
			page.touchscreen.tap(lb.x + lb.width / 2, lb.y + lb.height / 2),
		]);
		expect(popup.url()).toBe(await ring.getAttribute("href"));
		await popup.close();
	});

	test("a tap on a plain day names it, not as a link, and never drifts", async ({ page }) => {
		const el = await open(page);
		const { i, lang } = await plainDay(el);
		const p = await cellPoint(el, i);
		await page.touchscreen.tap(p.x, p.y);
		await expect(el.locator("[data-gh-day]")).toHaveText(lang);
		await expect(el.locator("[data-gh-label]")).not.toHaveAttribute("href", /./);
		expect(await el.locator("[data-gh-layer]").evaluate((s) => s.style.transform)).toBe("");
	});

	test("today, and the ring of days round it, sit clear of the label", async ({ page }) => {
		const el = await open(page);
		const label = (await el.locator("[data-gh-rest]").boundingBox())!;
		const k = (await el.locator("[data-gh-layer]").boundingBox())!.width / VIEW_W;
		const today = await cellPoint(el, 0);
		// Today's top neighbours' tops are 1.5 hexes up: below the text's foot.
		expect(today.y - 1.5 * 7.4 * 2 * k).toBeGreaterThan(label.y + label.height);
	});

	test("the label stays inside the body", async ({ page }) => {
		const el = await open(page);
		const body = (await el.locator("[data-gh-body]").boundingBox())!;
		const label = (await el.locator("[data-gh-rest]").boundingBox())!;
		expect(label.x + label.width).toBeLessThanOrEqual(body.x + body.width - 4);
		expect(label.y + label.height).toBeLessThanOrEqual(body.y + body.height - 4);
	});
});

test.describe("without JavaScript", () => {
	test.use({ javaScriptEnabled: false, viewport: { width: 1440, height: 900 } });

	test("the rest state renders and the PR days are plain links", async ({ page }) => {
		await stubGithub(page);
		await page.goto("/");
		const el = card(page);
		await expect(el.locator("[data-gh-rest]")).toBeVisible();
		await expect(el.locator("[data-gh-day]")).toBeHidden();
		const ring = el.locator("a[data-i]").first();
		const href = await ring.getAttribute("href");
		const [popup] = await Promise.all([page.waitForEvent("popup"), ring.click({ force: true })]);
		expect(popup.url()).toBe(href);
		await popup.close();
	});
});
