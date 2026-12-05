import { test, expect } from "./fixtures/test";
import type { Locator, Page } from "@playwright/test";
import { centre, R, spiral, VIEW_W } from "../src/widgets/github/shared";

/**
 * THE GITHUB CARD. Two years of days as a hex spiral round today, coloured
 * by each day's leading language. One label names a day: its project (the
 * public repository with the most of its commits) over that repository's
 * language, or the owner's stars where there is none (a private top
 * repository, or no commits); at rest, today. A day with a project links to
 * it; the upstream PR days are marked with GitHub's PR icon and link to their
 * PRs. Hovering any day (a tap on touch) names it; the label is one tab stop
 * whose arrow keys step through the days. On a fine pointer the comb drifts
 * toward the pointer as one layer. The data is the committed github.json, as
 * the page carries it, so days and repositories are read off the page, not
 * assumed.
 */

const card = (page: Page) => page.locator('[data-widget="github"]');

/** GitHub itself, for the links a test opens: answered locally. */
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

const label = (el: Locator) => el.locator("[data-gh-label]");
/** The label as read (its language line is set in capitals), in lower case. */
const labelText = async (el: Locator) =>
	((await label(el).innerText()) ?? "").replace(/\s+/g, " ").trim().toLowerCase();
/** A PR day's repository, as the label names it. */
const prRepo = async (el: Locator, i: number) =>
	((await el.locator(`a[data-i="${i}"]`).getAttribute("data-repo")) ?? "").toLowerCase();

/** The page's own day data (./src/widgets/github/shared.ts ClientData):
 *  each drawn day's project, as [full name, url, language, swatch, short
 *  name], or null; and the PR days' indexes. */
type Project = [string, string, string, string, string];
const dayData = async (el: Locator) =>
	el.evaluate((e) => {
		const d = JSON.parse(e.querySelector("[data-gh-data]")!.textContent!) as { days: string; repos: Project[] };
		const prs = [...e.querySelectorAll<HTMLElement>("a[data-i]")].map((a) => Number(a.dataset.i));
		const projects = [...d.days].map((c) => d.repos[c.charCodeAt(0) - 49] ?? null);
		return { projects, prs };
	});

/** The headline the label shows for a day with this project (or none). */
const headline = (p: Project | null) => (p ? `${p[4]} ${p[2]}`.trim().toLowerCase() : null);

/** A spiral index's centre on screen: through the comb's box, which
 *  includes its current drift. */
const cellPoint = async (el: Locator, i: number) => {
	const box = (await el.locator("[data-gh-layer]").boundingBox())!;
	const k = box.width / VIEW_W;
	const [q, r] = spiral(i + 1)[i]!;
	const [x, y] = centre(q, r);
	return { x: box.x + x * k, y: box.y + y * k };
};

/** A day of this kind, not a PR day, clear of the label: from ring 2 out
 *  (or a later index). */
const findDay = async (el: Locator, kind: "repo" | "stars", from = 7) => {
	const { projects, prs } = await dayData(el);
	for (let i = from; i < projects.length; i++) {
		if (prs.includes(i) || !projects[i] === (kind === "repo")) continue;
		const p = await cellPoint(el, i);
		const free = await el.evaluate(
			(e, [x, y]) => {
				const l = e.querySelector("[data-gh-label]")!.getBoundingClientRect();
				const b = e.querySelector(".wx-gh-body")!.getBoundingClientRect();
				const inside = (r: DOMRect, m: number) => x! > r.left - m && x! < r.right + m && y! > r.top - m && y! < r.bottom + m;
				return !inside(l, 12) && inside(b, -12);
			},
			[p.x, p.y],
		);
		if (free) return { i, project: projects[i] };
	}
	throw new Error(`no ${kind} day clear of the label`);
};

/** The mouse onto a day, and kept there while the drift settles under it. */
const hover = async (page: Page, el: Locator, i: number) => {
	for (let k = 0; k < 3; k++) {
		const p = await cellPoint(el, i);
		await page.mouse.move(p.x, p.y, { steps: 4 });
		await page.waitForTimeout(400);
	}
	return cellPoint(el, i);
};

const cursorAt = (page: Page, p: { x: number; y: number }) =>
	page.evaluate(([x, y]) => getComputedStyle(document.elementFromPoint(x!, y!)!).cursor, [p.x, p.y]);

test.describe("desktop", () => {
	test.use({ viewport: { width: 1440, height: 900 } });

	test("rest: today's headline, its project over its language and a link to it, or the stars alone", async ({ page }) => {
		const el = await open(page);
		const { projects, prs } = await dayData(el);
		expect(prs.length).toBeGreaterThan(0);
		const today = projects[0]!;
		if (today) {
			await expect(label(el)).toHaveAttribute("data-kind", "repo");
			expect(await labelText(el)).toBe(headline(today));
			await expect(label(el)).toHaveAttribute("href", today[1]);
			await expect(label(el).locator(".wx-gh-sw")).toBeVisible();
			await expect(label(el).locator(".wx-gh-figure")).toBeHidden();
		} else {
			await expect(label(el)).toHaveAttribute("data-kind", "stars");
			expect(await labelText(el)).toMatch(/^\d[\d,]* stars$/);
			await expect(label(el)).not.toHaveAttribute("href", /./);
		}
		await expect(label(el).locator(".wx-gh-pr")).toBeHidden();
	});

	test("the headlines: a project is a public github.com repository, named short when it is the owner's", async ({ page }) => {
		const el = await open(page);
		const { projects } = await dayData(el);
		const named = projects.filter((p) => p);
		expect(named.length).toBeGreaterThan(0);
		expect(projects.some((p) => !p)).toBe(true); // some days fall back to the stars
		for (const [full, url, , , short] of named as Project[]) {
			expect(url).toBe(`https://github.com/${full}`);
			expect(full.endsWith(`/${short}`) || full === short).toBe(true);
		}
	});

	test("upstream days are links to their PRs, in a new tab, named in full; then the label is the one other tab stop", async ({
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
		// From the handle, Tab walks the PR days (newest first), then the label,
		// then leaves the card. (WebKit leaves links out of the tab order unless
		// the visitor opts in.)
		test.skip(browserName === "webkit", "Safari tabs to links only with Option-Tab");
		await el.locator('a[href^="https://github.com/"]:not([data-i])').first().focus();
		const order: (string | null)[] = [];
		for (let k = 0; k <= links.length + 1; k++) {
			await page.keyboard.press("Tab");
			order.push(
				await page.evaluate(() => {
					const a = document.activeElement!;
					if (!a.closest('[data-widget="github"]')) return null;
					return a.matches("[data-gh-label]") ? "label" : a.getAttribute("aria-label");
				}),
			);
		}
		expect(order).toEqual([...links.map((l) => l.name), "label", null]);
	});

	test("focusing a PR day shows its repo in the label", async ({ page }) => {
		const el = await open(page);
		const pr = el.locator("a[data-i]").first();
		await pr.focus();
		await expect(label(el)).toHaveAttribute("data-kind", "pr");
		expect(await labelText(el)).toBe(await prRepo(el, Number(await pr.getAttribute("data-i"))));
	});

	test("hovering a day with a project names it, with a pointer cursor and its outline; a click opens the repository", async ({
		page,
	}) => {
		const el = await open(page);
		const { i, project } = await findDay(el, "repo");
		const p = await hover(page, el, i);
		expect(await labelText(el)).toBe(headline(project));
		await expect(label(el)).toHaveAttribute("href", project![1]);
		await expect(label(el)).toHaveAttribute("aria-label", new RegExp(`: ${project![0]}`));
		expect(await el.locator("[data-gh-hov]").getAttribute("d")).not.toBe("");
		expect(await cursorAt(page, p)).toBe("pointer");
		const [popup] = await Promise.all([page.waitForEvent("popup"), page.mouse.click(p.x, p.y)]);
		expect(popup.url()).toBe(project![1]);
		await popup.close();
	});

	test("hovering a day without one (private, or no commits) shows the stars, links nowhere, and leaving returns to today", async ({
		page,
	}) => {
		const el = await open(page);
		const rest = await labelText(el);
		const { i } = await findDay(el, "stars");
		const p = await hover(page, el, i);
		await expect(label(el)).toHaveAttribute("data-kind", "stars");
		expect(await labelText(el)).toMatch(/^\d[\d,]* stars$/);
		await expect(label(el)).not.toHaveAttribute("href", /./);
		await expect(label(el)).toHaveAttribute("aria-disabled", "true");
		expect(await cursorAt(page, p)).not.toBe("pointer");
		const popups: unknown[] = [];
		page.on("popup", (x) => popups.push(x));
		await page.mouse.click(p.x, p.y);
		await page.waitForTimeout(300);
		expect(popups).toHaveLength(0);
		await page.mouse.move(2, 2);
		await expect.poll(() => labelText(el)).toBe(rest);
		await expect(el.locator("[data-gh-hov]")).toHaveAttribute("d", "");
	});

	test("hovering a PR day names its repo with the PR icon, shrinks its hex a little, and a click opens the PR", async ({
		page,
	}) => {
		const el = await open(page);
		const pr = el.locator("a[data-i]").first();
		const p = await hover(page, el, Number(await pr.getAttribute("data-i")));
		expect(await labelText(el)).toBe(await prRepo(el, Number(await pr.getAttribute("data-i")))); // the repo alone
		await expect(label(el).locator(".wx-gh-pr")).toBeVisible();
		await expect(label(el)).toHaveAttribute("href", (await pr.getAttribute("href"))!);
		await expect(pr).toHaveClass(/is-on/);
		await expect
			.poll(() => pr.locator(".wx-gh-cell").evaluate((g) => new DOMMatrix(getComputedStyle(g).transform).a))
			.toBeLessThan(0.9);
		const [popup] = await Promise.all([page.waitForEvent("popup"), page.mouse.click(p.x, p.y)]);
		expect(popup.url()).toBe(await pr.getAttribute("href"));
		await popup.close();
	});

	test("the label's keys: arrows step through the days, Home returns to today, Enter opens the day's link", async ({
		page,
	}) => {
		const el = await open(page);
		const { projects, prs } = await dayData(el);
		const expected = async (i: number) =>
			prs.includes(i)
				? prRepo(el, i)
				: (headline(projects[i]!) ?? /^\d[\d,]* stars$/);
		const check = async (i: number) => {
			const want = await expected(i);
			if (typeof want === "string") await expect.poll(() => labelText(el)).toBe(want);
			else await expect.poll(() => labelText(el)).toMatch(want!);
		};
		await label(el).focus();
		await expect(label(el)).toHaveAttribute("aria-keyshortcuts", /ArrowLeft/);
		await check(0);
		for (let i = 1; i <= 3; i++) {
			await page.keyboard.press("ArrowLeft");
			await check(i);
		}
		await page.keyboard.press("ArrowRight");
		await check(2);
		expect(await el.locator("[data-gh-hov]").getAttribute("d")).not.toBe("");
		await page.keyboard.press("Home");
		await check(0);
		// Enter on a day with a link opens it.
		const linked = projects.findIndex((p, i) => p && !prs.includes(i));
		for (let k = 0; k < linked; k++) await page.keyboard.press("ArrowLeft");
		const [popup] = await Promise.all([page.waitForEvent("popup"), page.keyboard.press("Enter")]);
		expect(popup.url()).toBe(projects[linked]![1]);
		await popup.close();
		// Leaving the label returns it to today.
		await page.keyboard.press("Escape");
		await check(0);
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
			// Each PR day's icon is a shade of its own hex's ramp (tone on tone),
			// or the ink or the card where no shade reaches 3:1 with it.
			for (const a of await el.locator("a[data-i]").all()) {
				const [fill, icon] = await a.evaluate((x) => [
					getComputedStyle(x.querySelector(".wx-gh-cell > path")!).fill,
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
				expect(ratio(fill, icon)).toBeGreaterThanOrEqual(2.95); // ICON_MIN, less rounding
			}
			// A project's language swatch is its own colour, not a grey.
			const { i } = await findDay(el, "repo");
			await hover(page, el, i);
			const [cls, sw] = await label(el)
				.locator(".wx-gh-sw")
				.evaluate((s) => [s.getAttribute("class")!, getComputedStyle(s).backgroundColor]);
			expect(sw).not.toBe("rgba(0, 0, 0, 0)");
			if (/sw-\d/.test(cls)) {
				const [r, g, b] = sw.match(/\d+/g)!.map(Number);
				expect(Math.max(r!, g!, b!) - Math.min(r!, g!, b!)).toBeGreaterThan(30);
			}
			await page.mouse.move(2, 2);
		}
	});
});

test.describe("the entrance", () => {
	test.use({ viewport: { width: 1440, height: 900 } });

	test("replays the last fortnight on a canvas as the card is shown, once, and lands on the real card", async ({ page }) => {
		await page.goto("/");
		const el = card(page);
		await expect(el).toHaveAttribute("data-widget-state", "mounted", { timeout: 10_000 });
		// Mounted ahead of its reveal: set up, the comb transparent under the
		// canvas; the stars are the stars throughout.
		await expect(el).toHaveClass(/is-replaying/);
		await expect(el.locator("canvas.wx-gh-replay")).toHaveCount(1);
		const { projects, prs } = await dayData(el);
		await el.scrollIntoViewIfNeeded();
		// It steps, redrawing the canvas and naming each day in the label as
		// the centre reaches it, and ends on the real card at today.
		const frames = new Set<string>();
		const named: string[] = [];
		while (await el.evaluate((e) => e.classList.contains("is-replaying"))) {
			const shot = await el
				.locator("canvas.wx-gh-replay")
				.evaluate((c) => {
					const d = (c as HTMLCanvasElement).toDataURL();
					return `${d.length}:${d.slice(d.length >> 1, (d.length >> 1) + 64)}`;
				})
				.catch(() => "");
			if (shot) frames.add(shot);
			const t = await labelText(el);
			if (named.at(-1) !== t) named.push(t);
			await page.waitForTimeout(40);
		}
		expect(frames.size).toBeGreaterThan(3);
		// The fortnight's headlines, oldest first, as far as they differ.
		const fortnight: string[] = [];
		for (let i = 14; i >= 0; i--) {
			const t = prs.includes(i)
				? await prRepo(el, i)
				: (headline(projects[i]!) ?? "stars");
			if (fortnight.at(-1) !== t) fortnight.push(t);
		}
		const norm = (t: string) => (/^\d[\d,]* stars$/.test(t) ? "stars" : t);
		const seen = named.map(norm);
		expect(new Set(seen).size).toBeGreaterThan(1);
		for (const t of seen) expect(fortnight).toContain(t);
		expect(norm(await labelText(el))).toBe(fortnight.at(-1));
		await expect(el.locator("canvas")).toHaveCount(0);
		await expect(el.locator("svg.wx-gh-layer")).toBeVisible();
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

	test("a day is inert while it plays (the label follows the replay), and named once it has ended", async ({ page }) => {
		await page.goto("/");
		const el = card(page);
		await expect(el).toHaveAttribute("data-widget-state", "mounted", { timeout: 10_000 });
		await el.scrollIntoViewIfNeeded();
		await expect(el).toHaveAttribute("data-reveal-state", "in");
		// A day with a project, older than the fortnight the replay names.
		const { i, project } = await findDay(el, "repo", 15);
		const { projects } = await dayData(el);
		const fortnight = new Set(projects.slice(0, 15).map((p) => headline(p)));
		// Over that day while the card rises into place and the replay runs
		// (its last move, near the end, leaves the mouse on it): the label only
		// ever names the replay's days meanwhile (read together with the state:
		// the entrance may end between two reads).
		while (await el.evaluate((e) => e.classList.contains("is-replaying"))) {
			const p = await cellPoint(el, i);
			await page.mouse.move(p.x, p.y);
			const [still, kind, text] = await el.evaluate((e) => {
				const l = e.querySelector("[data-gh-label]") as HTMLElement;
				return [e.classList.contains("is-replaying"), l.dataset.kind, l.innerText.replace(/\s+/g, " ").trim().toLowerCase()];
			});
			if (still && kind === "repo" && !fortnight.has(headline(project))) expect(text).not.toBe(headline(project));
			await page.waitForTimeout(50);
		}
		// Ended with the mouse resting on it, unmoved: it is named.
		await expect.poll(() => labelText(el)).toBe(headline(project));
	});
});

test.describe("touch", () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

	test("the first tap on a PR day selects it and the label becomes its link; the second opens it", async ({ page }) => {
		const el = await open(page);
		const pr = el.locator("a[data-i]").first();
		const i = Number(await pr.getAttribute("data-i"));
		const p = await cellPoint(el, i);
		await page.touchscreen.tap(p.x, p.y);
		await expect(label(el)).toHaveAttribute("href", (await pr.getAttribute("href"))!);
		await expect(label(el)).toHaveAttribute("target", "_blank");
		await expect(label(el)).toHaveAttribute("rel", "noopener");
		await expect(label(el)).toHaveAttribute("aria-label", (await pr.getAttribute("aria-label"))!);
		expect(page.url()).not.toContain("github.com");
		const lb = (await label(el).boundingBox())!;
		expect(lb.height).toBeGreaterThanOrEqual(24);
		const [popup] = await Promise.all([
			page.waitForEvent("popup"),
			page.touchscreen.tap(lb.x + lb.width / 2, lb.y + lb.height / 2),
		]);
		expect(popup.url()).toBe(await pr.getAttribute("href"));
		await popup.close();
	});

	test("the first tap on a project's day names it and the label becomes its link, 24px or more; a tap on the label opens it", async ({
		page,
	}) => {
		const el = await open(page);
		const { i, project } = await findDay(el, "repo");
		const p = await cellPoint(el, i);
		const popups: unknown[] = [];
		page.on("popup", (x) => popups.push(x));
		await page.touchscreen.tap(p.x, p.y);
		await expect.poll(() => labelText(el)).toBe(headline(project));
		await expect(label(el)).toHaveAttribute("href", project![1]);
		await expect(label(el)).toHaveAttribute("aria-label", new RegExp(`: ${project![0]}`));
		await page.waitForTimeout(300);
		expect(popups).toHaveLength(0); // the first tap only selects
		const lb = (await label(el).boundingBox())!;
		expect(lb.height).toBeGreaterThanOrEqual(24);
		expect(lb.width).toBeGreaterThanOrEqual(24);
		const [popup] = await Promise.all([
			page.waitForEvent("popup"),
			page.touchscreen.tap(lb.x + lb.width / 2, lb.y + lb.height / 2),
		]);
		expect(popup.url()).toBe(project![1]);
		await popup.close();
	});

	test("a tap on a day without a project shows the stars and links nowhere; a tap elsewhere returns to today", async ({
		page,
	}) => {
		const el = await open(page);
		const rest = await labelText(el);
		const { i } = await findDay(el, "stars");
		const p = await cellPoint(el, i);
		await page.touchscreen.tap(p.x, p.y);
		await expect(label(el)).toHaveAttribute("data-kind", "stars");
		await expect(label(el)).not.toHaveAttribute("href", /./);
		expect(await el.locator("[data-gh-layer]").evaluate((s) => s.style.transform)).toBe("");
		// Off the card: back to today.
		const box = (await el.boundingBox())!;
		await page.touchscreen.tap(3, box.y + box.height / 2); // the page's margin
		await expect.poll(() => labelText(el)).toBe(rest);
	});

	test("a tap on another day moves the selection to it", async ({ page }) => {
		const el = await open(page);
		const pr = el.locator("a[data-i]").first();
		const p = await cellPoint(el, Number(await pr.getAttribute("data-i")));
		await page.touchscreen.tap(p.x, p.y);
		await expect(label(el)).toHaveAttribute("data-kind", "pr");
		const { i } = await findDay(el, "stars");
		const q = await cellPoint(el, i);
		await page.touchscreen.tap(q.x, q.y);
		await expect(label(el)).toHaveAttribute("data-kind", "stars");
		await expect(label(el)).not.toHaveAttribute("href", /./);
	});

	test("today, and the ring of days round it, sit clear of the label", async ({ page }) => {
		const el = await open(page);
		const lb = (await label(el).boundingBox())!;
		const k = (await el.locator("[data-gh-layer]").boundingBox())!.width / VIEW_W;
		const today = await cellPoint(el, 0);
		// Today's top neighbours' tops are 1.5 hexes up: below the text's foot.
		expect(today.y - 3 * R * k).toBeGreaterThan(lb.y + lb.height);
	});

	test("the label stays inside the body", async ({ page }) => {
		const el = await open(page);
		const body = (await el.locator(".wx-gh-body").boundingBox())!;
		const lb = (await label(el).boundingBox())!;
		expect(lb.x + lb.width).toBeLessThanOrEqual(body.x + body.width - 4);
		expect(lb.y + lb.height).toBeLessThanOrEqual(body.y + body.height - 4);
	});
});

test.describe("without JavaScript", () => {
	test.use({ javaScriptEnabled: false, viewport: { width: 1440, height: 900 } });

	test("today's headline renders and the PR days are plain links", async ({ page }) => {
		await stubGithub(page);
		await page.goto("/");
		const el = card(page);
		await expect(label(el)).toBeVisible();
		expect(await labelText(el)).not.toBe("");
		const pr = el.locator("a[data-i]").first();
		const href = await pr.getAttribute("href");
		const [popup] = await Promise.all([page.waitForEvent("popup"), pr.click({ force: true })]);
		expect(popup.url()).toBe(href);
		await popup.close();
	});
});
