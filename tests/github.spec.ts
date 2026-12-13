import { test, expect } from "./fixtures/test";
import type { Locator, Page } from "@playwright/test";
import { centre, R, spiral, VIEW_W } from "../src/widgets/github/shared";

/**
 * THE GITHUB CARD. Two years of days as a hex spiral round today, coloured
 * by each day's leading language. One label names a day: its project (the
 * public repository with the most of its commits) over that repository's
 * language, or the owner's stars where there is none (a private top
 * repository, or no commits); at rest, the stars. The label is always a
 * link: to the day's project, or for the stars, the owner's repositories;
 * the upstream PR days are marked with GitHub's PR icon and link to their
 * PRs. Hovering any day (a tap on touch) names it; the label is one tab stop
 * whose arrow keys step through the days. On a fine pointer the comb drifts
 * toward the pointer as one layer. The data is the committed github.json, as
 * the page carries it, so days and repositories are read off the page, not
 * assumed.
 */

const card = (page: Page) => page.locator('[data-widget="github"]');

// WebKit runs the whole page (its WebGL halftones, every card) several times
// slower, and with ten workers sharing a machine a desktop page alone can take
// 20s to mount this card: more time there, not less checking.
test.beforeEach(({ browserName }) => test.slow(browserName === "webkit", "WebKit loads the page slowly under parallel workers"));

/** GitHub itself, for the links a test opens: answered locally. */
const stubGithub = (page: Page) =>
	page.context().route("https://github.com/**", (route) => route.fulfill({ body: "stub", contentType: "text/plain" }));

const open = async (page: Page) => {
	await stubGithub(page);
	await page.goto("/");
	const el = card(page);
	await el.scrollIntoViewIfNeeded();
	await expect(el).toHaveAttribute("data-widget-state", "mounted", { timeout: 30_000 });
	// Its entrance moves it: measure once it has landed.
	await expect(el).toHaveAttribute("data-reveal-state", "in", { timeout: 10_000 });
	await el.evaluate((e) => Promise.all(e.getAnimations({ subtree: true }).map((a) => a.finished)));
	// And its own entrance, the replay, has ended.
	await expect(el).not.toHaveClass(/is-replaying/, { timeout: 10_000 });
	return el;
};

const label = (el: Locator) => el.locator("[data-gh-label]");
/** The label as read (its language line is set in capitals), in lower case. */
/** The page, with the card mounted ahead of its reveal: its entrance set up.
 *  A page whose script runs only after the reveal's 3s fallback has shown
 *  every card shows this one at once, with no entrance (by design), which a
 *  machine loaded with parallel browsers can cause; so it is loaded again,
 *  a moment later, up to five times. */
const armed = async (page: Page) => {
	for (let k = 0; k < 5; k++) {
		if (k) await page.waitForTimeout(1000);
		await page.goto("/");
		const el = card(page);
		await expect(el).toHaveAttribute("data-widget-state", "mounted", { timeout: 30_000 });
		// Wait for the reveal's coordinator to decide the card's fate, not just
		// for the mount: on a loaded runner the card can mount (and set its
		// entrance up) while the page is still armed, and the coordinator run
		// only after the page's 3s fallback has disarmed it. It then shows every
		// card at once, so the entrance ends unplayed, the card being out of
		// sight. "pending" is the coordinator holding the card for its entrance.
		await expect(el).toHaveAttribute("data-reveal-state", /^(pending|in)$/, { timeout: 30_000 });
		if (await el.evaluate((e) => e.dataset.revealState === "pending" && e.classList.contains("is-replaying"))) return el;
	}
	throw new Error("the card's entrance was never held for: the page ran its script after the reveal's fallback, five times");
};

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

/** The label at rest, as read. */
const STARS = /^\d[\d,]* stars$/;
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

/** A day of this kind, not a PR day nor beside one, clear of the label:
 *  from ring 2 out (or a later index). Beside one, a tap is not the day's:
 *  Chromium's touch adjustment moves a tap that lands next to a link onto
 *  the link, the PR day's. One read of the page. */
const findDay = async (el: Locator, kind: "repo" | "stars", from = 7) => {
	const { projects, prs } = await dayData(el);
	const cells = spiral(projects.length);
	const units = cells.map(([q, r]) => centre(q, r));
	const besidePr = cells.map(([q, r]) =>
		prs.some((p) => {
			const [pq, pr] = cells[p]!;
			const dq = q - pq;
			const dr = r - pr;
			return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2 === 1;
		}),
	);
	const i = await el.evaluate(
		(e, { units, want, from, prs, besidePr, has, W }) => {
			const box = e.querySelector("[data-gh-layer]")!.getBoundingClientRect();
			const l = e.querySelector("[data-gh-label]")!.getBoundingClientRect();
			const b = e.querySelector(".wx-gh-body")!.getBoundingClientRect();
			const k = box.width / W;
			const inside = (r: DOMRect, x: number, y: number, m: number) =>
				x > r.left - m && x < r.right + m && y > r.top - m && y < r.bottom + m;
			for (let i = from; i < units.length; i++) {
				if (prs.includes(i) || besidePr[i] || has[i] !== want) continue;
				const [ux, uy] = units[i]!;
				const x = box.x + ux * k;
				const y = box.y + uy * k;
				if (!inside(l, x, y, 12) && inside(b, x, y, -12)) return i;
			}
			return -1;
		},
		{ units, want: kind === "repo", from, prs, besidePr, has: projects.map((p) => !!p), W: VIEW_W },
	);
	if (i < 0) throw new Error(`no ${kind} day clear of the label`);
	return { i, project: projects[i]! };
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

	test("rest: the stars alone, linking to the owner's repositories, named", async ({ page }) => {
		const el = await open(page);
		await expect(label(el)).toHaveAttribute("data-kind", "stars");
		expect(await labelText(el)).toMatch(STARS);
		await expect(label(el)).toHaveAttribute("href", /^https:\/\/github\.com\/[\w-]+\?tab=repositories$/);
		await expect(label(el)).toHaveAttribute("aria-label", /^\d[\d,]* stars on GitHub$/);
		await expect(label(el).locator(".wx-gh-pr")).toBeHidden();
		await expect(label(el).locator(".wx-gh-line")).toBeHidden();
		await expect(el.locator("[data-gh-hov]")).toHaveAttribute("d", "");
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

	test("hovering a day without one (private, or no commits) shows the stars, and its hex opens nothing; leaving returns to rest", async ({
		page,
	}) => {
		const el = await open(page);
		const { i: j, project } = await findDay(el, "repo");
		const { i } = await findDay(el, "stars");
		await hover(page, el, j);
		expect(await labelText(el)).toBe(headline(project));
		const p = await hover(page, el, i);
		await expect(label(el)).toHaveAttribute("data-kind", "stars");
		expect(await labelText(el)).toMatch(STARS);
		await expect(label(el)).toHaveAttribute("aria-label", /: no public project\. \d[\d,]* stars on GitHub$/);
		expect(await el.locator("[data-gh-hov]").getAttribute("d")).not.toBe("");
		expect(await cursorAt(page, p)).not.toBe("pointer");
		const popups: unknown[] = [];
		page.on("popup", (x) => popups.push(x));
		await page.mouse.click(p.x, p.y);
		await page.waitForTimeout(300);
		expect(popups).toHaveLength(0);
		await hover(page, el, j);
		await page.mouse.move(2, 2);
		await expect.poll(() => labelText(el)).toMatch(STARS);
		await expect(label(el)).toHaveAttribute("aria-label", /^\d[\d,]* stars on GitHub$/);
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

	test("the label's keys: ArrowLeft steps back from the stars through the days, ArrowRight forward to them, Escape returns; each day said; Enter opens", async ({
		page,
	}) => {
		const el = await open(page);
		const { projects, prs } = await dayData(el);
		const expected = async (i: number) =>
			i < 0 ? STARS : prs.includes(i) ? prRepo(el, i) : (headline(projects[i]!) ?? STARS);
		const check = async (i: number) => {
			const want = await expected(i);
			if (typeof want === "string") await expect.poll(() => labelText(el)).toBe(want);
			else await expect.poll(() => labelText(el)).toMatch(want);
		};
		const live = el.locator("[data-gh-live]");
		await label(el).focus();
		await expect(label(el)).toHaveAttribute("aria-keyshortcuts", /ArrowLeft/);
		await check(-1);
		for (let i = 0; i <= 3; i++) {
			await page.keyboard.press("ArrowLeft");
			await check(i);
			await expect(live).toHaveText((await label(el).getAttribute("aria-label"))!);
		}
		await expect(live).toHaveText(/^Dec \d+: |^[A-Z][a-z]{2} \d+: |pull request/);
		await page.keyboard.press("ArrowRight");
		await check(2);
		// A PR day shrinks its own hex; any other day gets the hover overlay.
		const hov = await el.locator("[data-gh-hov]").getAttribute("d");
		if (prs.includes(2)) expect(hov).toBe("");
		else expect(hov).not.toBe("");
		await page.keyboard.press("Escape");
		await check(-1);
		await page.keyboard.press("ArrowLeft");
		await check(0);
		await page.keyboard.press("ArrowRight");
		await check(-1);
		// Enter on a day with a project opens it.
		const linked = projects.findIndex((p, i) => p && !prs.includes(i));
		for (let k = 0; k <= linked; k++) await page.keyboard.press("ArrowLeft");
		await check(linked);
		const [popup] = await Promise.all([page.waitForEvent("popup"), page.keyboard.press("Enter")]);
		expect(popup.url()).toBe(projects[linked]![1]);
		await popup.close();
		// Leaving the label returns it to the stars.
		await label(el).evaluate((l) => (l as HTMLElement).blur());
		await check(-1);
	});

	test("the keys step only through the days the card shows", async ({ page }) => {
		const el = await open(page);
		const { projects } = await dayData(el);
		await label(el).focus();
		// Stepped in the page (hundreds of presses): each outlined hex's centre
		// must be inside the body, until the keys stop moving.
		const { steps, outside } = await el.evaluate((e, n) => {
			const l = e.querySelector<HTMLElement>("[data-gh-label]")!;
			const hov = e.querySelector<SVGGraphicsElement>("[data-gh-hov]")!;
			const v = e.querySelector(".wx-gh-body")!.getBoundingClientRect();
			const seen = new Set<string>();
			let outside = 0;
			let prev = "";
			for (let k = 0; k < n + 5; k++) {
				l.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true }));
				const d = hov.getAttribute("d") ?? "";
				if (!d) continue; // a PR day (its own hex shrinks)
				if (d === prev) break; // the last day the card shows: it stays
				prev = d;
				seen.add(d);
				const h = hov.getBoundingClientRect();
				const [x, y] = [h.left + h.width / 2, h.top + h.height / 2];
				if (!(x > v.left && x < v.right && y > v.top && y < v.bottom)) outside++;
			}
			return { steps: seen.size, outside };
		}, projects.length);
		expect(outside).toBe(0);
		expect(steps).toBeGreaterThan(100);
		expect(steps).toBeLessThan(projects.length);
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
			.poll(() => layer.evaluate((s) => new DOMMatrix(getComputedStyle(s).transform).e), { timeout: 10_000 })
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
		// One load, the theme switched as the page's own toggle does.
		const el = await open(page);
		for (const [theme, empty] of [
			["light", "rgb(241, 240, 236)"],
			["dark", "rgb(38, 37, 33)"],
		] as const) {
			await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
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

	test("replays the last fortnight on a canvas as the card is shown, once, naming its days, and settles on the stars", async ({
		page,
	}) => {
		// Recorded in the page, not polled from here (a canvas read from the
		// test is slow enough in WebKit to miss frames): a few pixels of the
		// canvas a frame, and the label's text as it changes.
		await page.addInitScript(() => {
			const rec: { frames: Set<string>; named: string[] } = { frames: new Set(), named: [] };
			(window as unknown as { __gh: typeof rec }).__gh = rec;
			addEventListener("DOMContentLoaded", () => {
				const card = document.querySelector('[data-widget="github"]')!;
				const label = card.querySelector<HTMLElement>("[data-gh-label]")!;
				const read = () => label.innerText.replace(/\s+/g, " ").trim().toLowerCase();
				rec.named.push(read());
				new MutationObserver(() => rec.named.at(-1) !== read() && rec.named.push(read())).observe(label, {
					subtree: true,
					childList: true,
					characterData: true,
					attributes: true,
				});
				const tick = () => {
					const c = card.querySelector<HTMLCanvasElement>("canvas.wx-gh-replay");
					if (c && c.width > 1) {
						const g = c.getContext("2d")!;
						let h = "";
						for (let k = 1; k < 8; k++) h += g.getImageData((c.width * k) >> 3, (c.height * k) >> 3, 1, 1).data.join();
						rec.frames.add(h);
					}
					requestAnimationFrame(tick);
				};
				requestAnimationFrame(tick);
			});
		});
		// Mounted ahead of its reveal: set up, the comb transparent under the canvas.
		const el = await armed(page);
		await expect(el.locator("canvas.wx-gh-replay")).toHaveCount(1);
		const { projects, prs } = await dayData(el);
		await el.scrollIntoViewIfNeeded();
		await expect(el).not.toHaveClass(/is-replaying/, { timeout: 10_000 });
		const { frames, named } = await page.evaluate(() => {
			const r = (window as unknown as { __gh: { frames: Set<string>; named: string[] } }).__gh;
			return { frames: r.frames.size, named: r.named };
		});
		expect(frames).toBeGreaterThan(3);
		// The fortnight's headlines, oldest first, as far as they differ.
		const fortnight = new Set<string>(["stars"]);
		for (let i = 14; i >= 0; i--) fortnight.add(prs.includes(i) ? await prRepo(el, i) : (headline(projects[i]!) ?? "stars"));
		const norm = (t: string) => (STARS.test(t) ? "stars" : t);
		const seen = named.map(norm);
		// It starts and settles on the stars, and names several of the days between.
		expect(seen[0]).toBe("stars");
		expect(seen.at(-1)).toBe("stars");
		expect(new Set(seen).size).toBeGreaterThan(2);
		for (const t of seen) expect(fortnight).toContain(t);
		// Settled: the stars' link and name.
		await expect(label(el)).toHaveAttribute("href", /\?tab=repositories$/);
		await expect(label(el)).toHaveAttribute("aria-label", /^\d[\d,]* stars on GitHub$/);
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
		await expect(el).toHaveAttribute("data-widget-state", "mounted", { timeout: 30_000 });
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
		const el = await armed(page);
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
		const el = await armed(page);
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

	test("a tap on a day without a project shows the stars and opens nothing; a tap elsewhere returns to rest", async ({
		page,
	}) => {
		const el = await open(page);
		const { i: j } = await findDay(el, "repo");
		const q = await cellPoint(el, j);
		await page.touchscreen.tap(q.x, q.y);
		await expect(label(el)).toHaveAttribute("data-kind", "repo");
		const { i } = await findDay(el, "stars");
		const p = await cellPoint(el, i);
		const popups: unknown[] = [];
		page.on("popup", (x) => popups.push(x));
		await page.touchscreen.tap(p.x, p.y);
		await expect(label(el)).toHaveAttribute("data-kind", "stars");
		await expect(label(el)).toHaveAttribute("aria-label", /: no public project\./);
		await page.touchscreen.tap(p.x, p.y); // a second tap: nothing to open
		await page.waitForTimeout(300);
		expect(popups).toHaveLength(0);
		expect(await el.locator("[data-gh-layer]").evaluate((s) => s.style.transform)).toBe("");
		// Off the card: back to rest.
		await page.touchscreen.tap(q.x, q.y);
		await expect(label(el)).toHaveAttribute("data-kind", "repo");
		const box = (await el.boundingBox())!;
		await page.touchscreen.tap(3, box.y + box.height / 2); // the page's margin
		await expect.poll(() => labelText(el)).toMatch(STARS);
		await expect(label(el)).toHaveAttribute("aria-label", /^\d[\d,]* stars on GitHub$/);
	});

	test("a tap on another day moves the selection to it", async ({ page }) => {
		const el = await open(page);
		const pr = el.locator("a[data-i]").first();
		const p = await cellPoint(el, Number(await pr.getAttribute("data-i")));
		await page.touchscreen.tap(p.x, p.y);
		await expect(label(el)).toHaveAttribute("data-kind", "pr");
		const { i, project } = await findDay(el, "repo");
		const q = await cellPoint(el, i);
		await page.touchscreen.tap(q.x, q.y);
		await expect(label(el)).toHaveAttribute("data-kind", "repo");
		await expect(label(el)).toHaveAttribute("href", project![1]);
	});

	test("Enter on a PR link opens it, with the card partly scrolled off the top", async ({ page, browserName }) => {
		const el = await open(page);
		const pr = el.locator("a[data-i]").first();
		const href = (await pr.getAttribute("href"))!;
		// From the handle (focused without scrolling, WebKit straight onto the
		// PR: it tabs to links only with Option-Tab) …
		if (browserName === "webkit") await pr.evaluate((a) => (a as SVGAElement).focus({ preventScroll: true }));
		else
			await el
				.locator('a[href^="https://github.com/"]:not([data-i])')
				.first()
				.evaluate((a) => (a as HTMLElement).focus({ preventScroll: true }));
		// … with the card's top third above the viewport (the comb under the
		// viewport's corner, where a keyboard's click "happens"), the PR day
		// still on screen …
		await el.evaluate((e) => {
			document.body.style.paddingBottom = "100vh"; // room to scroll it up (it is near the page's foot)
			const r = e.getBoundingClientRect();
			scrollBy({ top: r.top + r.height / 3, behavior: "instant" });
		});
		await expect.poll(async () => (await el.locator("[data-gh-layer]").boundingBox())!.y).toBeLessThan(0);
		// … Tab onto it, and Enter.
		if (browserName !== "webkit") await page.keyboard.press("Tab");
		await expect(pr).toBeFocused();
		const [popup] = await Promise.all([page.waitForEvent("popup"), page.keyboard.press("Enter")]);
		expect(popup.url()).toBe(href);
		await popup.close();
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

	test("the stars render, a named link, and the PR days are plain links", async ({ page }) => {
		await stubGithub(page);
		await page.goto("/");
		const el = card(page);
		await expect(label(el)).toBeVisible();
		expect(await labelText(el)).toMatch(STARS);
		await expect(label(el)).toHaveAttribute("href", /\?tab=repositories$/);
		await expect(label(el)).toHaveAttribute("aria-label", /^\d[\d,]* stars on GitHub$/);
		const pr = el.locator("a[data-i]").first();
		const href = await pr.getAttribute("href");
		const [popup] = await Promise.all([page.waitForEvent("popup"), pr.click({ force: true })]);
		expect(popup.url()).toBe(href);
		await popup.close();
	});
});
