import { test, expect, type Page } from "./fixtures/test";
import { JAZZ, PRESETS, rgb, saveTheme, themeColour } from "./fixtures/theme";

/**
 * THE THEME, SITE-WIDE, AND THE EDGE EVERY BOX IS DRAWN IN.
 *
 * The theme is three registered colours (--theme-paper, --theme-ink,
 * --theme-accent; theme/design-system/src/tokens/theme.css), paper's by
 * default. /chat sets and saves one (localStorage "theme", `{ theme }`,
 * src/chat/theme-page.ts) and the painter, inline in Layout.astro's <head>,
 * puts the saved one on <html> on every page, before first paint and after
 * every swap. Every other colour derives from the three in CSS. These assert
 * on what the theme RESOLVES to (the page colour), not only on the inline
 * properties.
 *
 *   1. DEFAULT   a first visit is paper, with nothing set or saved.
 *   2. CARRIES   a theme set on /chat is on /txt, a post, /about and a demo,
 *                from the first frame, through a reload and in a new tab.
 *   3. CLEAR     the footer's clear chip shows only while a theme is saved,
 *                and clearing removes it and repaints paper; "reset the
 *                theme" on /chat does the same; `clear` there keeps it.
 *   4. EDGE      a card is the design's box: a DASHED edge at the box corner.
 *   5. SCOPE     a palette on an element re-derives the tokens inside it.
 */

const ASK = `http://127.0.0.1:${process.env.PW_STUB_PORT ?? 8797}`;
const SSE = "https://spotify-stream-player-j2yxapx3oa-uk.a.run.app/**";

const html = (page: Page) => page.locator("html");
const pageColour = (page: Page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
const saved = (page: Page) => page.evaluate(() => localStorage.getItem("theme"));
const clearChip = (page: Page) => page.locator(".site-footer [data-theme-clear]");
const inline = (page: Page) =>
	page.evaluate(() => ["paper", "ink", "accent"].map((c) => document.documentElement.style.getPropertyValue(`--theme-${c}`)));

/** The chat (/) on the stub Worker, started. */
async function openChat(page: Page) {
	await page.route(SSE, (route) => route.abort());
	await page.addInitScript((u) => ((window as { __chatAskUrl?: string }).__chatAskUrl = u), ASK);
	await page.goto("/");
	await expect(page.getByRole("navigation", { name: "Suggested questions" }).getByRole("button").first()).toBeVisible({ timeout: 15_000 });
}
async function ask(page: Page, q: string) {
	const box = page.getByRole("textbox", { name: "Ask Tristan a question" });
	await box.fill(q);
	await box.press("Enter");
}

/** The first framed card on the home page (the videos tile is chrome={false}). */
const CARD = ".home .ds-widget-grid .ds-card:not(.ds-card--chrome-false)";

test("a first visit is paper: nothing set, nothing saved, no light/dark attribute", async ({ page }) => {
	await page.goto("/txt/");
	expect(await saved(page)).toBeNull();
	expect(await inline(page)).toEqual(["", "", ""]);
	expect(await pageColour(page)).toBe(rgb(PRESETS.paper.paper));
	expect(await html(page).getAttribute("data-theme")).toBeNull();
	expect(await html(page).getAttribute("data-themed")).toBeNull();
	await expect(clearChip(page)).toBeHidden();
});

test("a theme set on /chat carries to /txt, a post, /about and a demo, from the first frame", async ({ page }) => {
	await openChat(page);
	await ask(page, "theme night");
	await expect.poll(() => themeColour(page), { timeout: 15_000 }).toBe(rgb(PRESETS.night.paper));
	expect(JSON.parse((await saved(page))!)).toEqual({ theme: PRESETS.night });

	// Read the page colour as the document is parsed, before any module runs:
	// the painter is inline in <head>, so there is no frame of paper.
	await page.addInitScript(() => {
		document.addEventListener("DOMContentLoaded", () => {
			(window as unknown as { __atParse: string }).__atParse = getComputedStyle(document.documentElement).getPropertyValue("--theme-paper");
		});
	});
	for (const path of ["/txt/", "/txt/asserting-on-agent-behavior/", "/about/", "/demo/trie-autocomplete/"]) {
		await page.goto(path);
		expect(await page.evaluate(() => (window as unknown as { __atParse: string }).__atParse), path).toBe(rgb(PRESETS.night.paper));
		expect(await inline(page), path).toEqual([PRESETS.night.paper, PRESETS.night.ink, PRESETS.night.accent]);
		expect(await page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor), path).toBe(rgb(PRESETS.night.paper));
	}
});

test("a swap paints it too: a link from /chat to /txt keeps the theme", async ({ page }) => {
	await saveTheme(page, JAZZ);
	await openChat(page);
	expect(await themeColour(page)).toBe(rgb(JAZZ.paper));
	await expect(html(page)).toHaveAttribute("data-p10k-style", "rainbow");
	await page.locator(".site-header").getByRole("link", { name: "Writing" }).click();
	await expect(page).toHaveURL(/\/txt\/$/);
	expect(await inline(page)).toEqual([JAZZ.paper, JAZZ.ink, JAZZ.accent]);
	expect(await pageColour(page)).toBe(rgb(JAZZ.paper));
});

test("the saved theme survives a reload and a new tab", async ({ page, context }) => {
	await saveTheme(page, JAZZ);
	await page.goto("/about/");
	await page.reload();
	expect(await pageColour(page)).toBe(rgb(JAZZ.paper));
	const other = await context.newPage();
	await other.goto("/txt/");
	expect(await other.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe(rgb(JAZZ.paper));
});

test("an old light/dark value, or anything the Theme schema refuses, is paper", async ({ page }) => {
	await page.goto("/txt/");
	// The painter checks as strictly as the page's Theme.safeParse: every
	// field, a name, the hexes, a prompt style, and nothing extra.
	const bad = [
		"dark",
		{ theme: { paper: "red", ink: "#000000", accent: "#000000" } },
		{ theme: { ...JAZZ, name: "Jazz!" } },
		{ theme: { ...JAZZ, extra: 1 } },
		{ theme: { ...JAZZ, prompt: "classic" } },
		{ theme: { paper: JAZZ.paper, ink: JAZZ.ink, accent: JAZZ.accent, prompt: "lean" } },
	];
	for (const v of bad) {
		await page.evaluate((x) => localStorage.setItem("theme", typeof x === "string" ? x : JSON.stringify(x)), v);
		await page.reload();
		expect(await inline(page), JSON.stringify(v)).toEqual(["", "", ""]);
		expect(await pageColour(page)).toBe(rgb(PRESETS.paper.paper));
		await expect(clearChip(page)).toBeHidden();
	}
});

test("another tab's change is this tab's: a theme saved there paints here, and a clear there clears here", async ({ page, context }) => {
	await openChat(page);
	const other = await context.newPage();
	await other.goto("/txt/");
	await other.evaluate((v) => localStorage.setItem("theme", v), JSON.stringify({ theme: JAZZ }));
	await expect.poll(() => themeColour(page)).toBe(rgb(JAZZ.paper));
	await expect(html(page)).toHaveAttribute("data-p10k-style", "rainbow");
	await other.evaluate(() => localStorage.removeItem("theme"));
	await expect.poll(() => themeColour(page)).toBe(rgb(PRESETS.paper.paper));
	await expect(html(page)).toHaveAttribute("data-p10k-style", "lean");
});

test("the footer's clear shows only while a theme is saved; clearing removes it and repaints paper", async ({ page }) => {
	await page.goto("/txt/");
	await page.evaluate((v) => localStorage.setItem("theme", v), JSON.stringify({ theme: JAZZ }));
	await page.reload();
	expect(await pageColour(page)).toBe(rgb(JAZZ.paper));
	await expect(clearChip(page)).toBeVisible();
	await expect(clearChip(page)).toHaveAccessibleName("Clear the theme");
	await clearChip(page).click();
	expect(await saved(page)).toBeNull();
	expect(await inline(page)).toEqual(["", "", ""]);
	await expect.poll(() => pageColour(page)).toBe(rgb(PRESETS.paper.paper));
	await expect(clearChip(page)).toBeHidden();
	await page.reload();
	expect(await pageColour(page)).toBe(rgb(PRESETS.paper.paper));
});

test("clearing by keyboard leaves focus on the footer's Sound chip, not <body>", async ({ page }) => {
	await saveTheme(page, JAZZ);
	await page.goto("/txt/");
	await clearChip(page).focus();
	await page.keyboard.press("Enter");
	await expect(clearChip(page)).toBeHidden();
	await expect(page.locator(".site-footer [data-sound-toggle]")).toBeFocused();
});

test("a Clear on another page is what /chat knows next: p10k after it asks for the other look of paper's", async ({ page }) => {
	await openChat(page);
	await ask(page, "theme night");
	await expect.poll(() => themeColour(page), { timeout: 15_000 }).toBe(rgb(PRESETS.night.paper));
	await expect(page.locator("#chat-log")).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
	await ask(page, "rainbow prompt");
	await expect(html(page)).toHaveAttribute("data-p10k-style", "rainbow", { timeout: 15_000 });
	await expect(page.locator("#chat-log")).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
	// To a page with the footer by a swap (/about and /txt open in the
	// chat's tray now, which has none), Clear there, and back by a swap.
	await page.evaluate(() => {
		const a = Object.assign(document.createElement("a"), { href: "/credits/" });
		document.body.append(a);
		a.click();
	});
	await expect(page).toHaveURL(/\/credits\/$/);
	await clearChip(page).click();
	expect(await saved(page)).toBeNull();
	await page.locator(".site-header__brand").click();
	await expect(page).toHaveURL(/\/$/);
	await expect(page.getByRole("textbox", { name: "Ask Tristan a question" })).toBeVisible();
	expect(await themeColour(page)).toBe(rgb(PRESETS.paper.paper));
	await expect(html(page)).toHaveAttribute("data-p10k-style", "lean");
	// p10k flips paper's lean to rainbow, and keeps paper's colours: no
	// night brought back from a stale half.
	await ask(page, "p10k");
	await expect(page.locator("#chat-log .chat-echo").last()).toContainText("p10k rainbow", { timeout: 15_000 });
	await expect(html(page)).toHaveAttribute("data-p10k-style", "rainbow", { timeout: 15_000 });
	expect(await themeColour(page)).toBe(rgb(PRESETS.paper.paper));
});

test("a session's link shows its view without saving it, and a reload paints that view from the first frame", async ({ page, browser }) => {
	await openChat(page);
	await ask(page, "theme night");
	await expect(page).toHaveURL(/\?s=[A-Za-z0-9_-]{22}$/, { timeout: 15_000 });
	const link = page.url();
	// Someone else, with their own (jazz) theme saved, opens the link.
	const ctx = await browser.newContext();
	const other = await ctx.newPage();
	await saveTheme(other, JAZZ);
	await other.addInitScript((u) => ((window as { __chatAskUrl?: string }).__chatAskUrl = u), ASK);
	await other.goto(link);
	await expect.poll(() => themeColour(other), { timeout: 15_000 }).toBe(rgb(PRESETS.night.paper));
	expect(JSON.parse((await saved(other))!).theme.name).toBe("jazz");
	await other.addInitScript(() => {
		document.addEventListener("DOMContentLoaded", () => {
			(window as unknown as { __atParse: string }).__atParse = getComputedStyle(document.documentElement).getPropertyValue("--theme-paper");
		});
	});
	await other.reload();
	expect(await other.evaluate(() => (window as unknown as { __atParse: string }).__atParse)).toBe(rgb(PRESETS.night.paper));
	// Without the link, their own theme.
	await other.goto("/txt/");
	expect(await themeColour(other)).toBe(rgb(JAZZ.paper));
	await ctx.close();
});

test("a demo's panel carries the clear chip too", async ({ page }) => {
	await saveTheme(page, JAZZ);
	await page.goto("/demo/trie-autocomplete/");
	const panel = page.locator("[data-demo-panel]");
	if (await panel.isHidden()) await page.locator("[data-demo-reopen]").click();
	await expect(panel.locator("[data-theme-clear]")).toBeVisible();
});

test('"reset the theme" on /chat removes the saved one; `clear` keeps the look', async ({ page }) => {
	await openChat(page);
	await ask(page, "theme sky");
	await expect.poll(() => themeColour(page), { timeout: 15_000 }).toBe(rgb(PRESETS.sky.paper));
	await expect(page.locator("#chat-log")).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
	await ask(page, "clear");
	await expect(page.locator("#chat-log .chat-turn")).toHaveCount(0);
	expect(await themeColour(page)).toBe(rgb(PRESETS.sky.paper));
	expect(JSON.parse((await saved(page))!).theme.name).toBe("sky");

	await ask(page, "reset the theme");
	await expect.poll(() => themeColour(page), { timeout: 15_000 }).toBe(rgb(PRESETS.paper.paper));
	expect(await saved(page)).toBeNull();
	await page.goto("/txt/");
	expect(await pageColour(page)).toBe(rgb(PRESETS.paper.paper));
});

test("a card is drawn in the dashed edge at the box corner, all from tokens", async ({ page }) => {
	await page.goto("/2026/");
	const card = page.locator(CARD).first();
	await expect(card).toHaveCount(1);

	const got = await card.evaluate((el) => {
		const cs = getComputedStyle(el);
		const root = getComputedStyle(document.documentElement);
		// Resolve the edge colour token to the same serialisation as the border.
		const probe = document.createElement("span");
		probe.style.color = "var(--border-color)";
		document.body.append(probe);
		const edge = getComputedStyle(probe).color;
		probe.remove();
		return {
			width: cs.borderTopWidth,
			styles: [cs.borderTopStyle, cs.borderRightStyle, cs.borderBottomStyle, cs.borderLeftStyle],
			colour: cs.borderTopColor,
			edge,
			radius: cs.borderTopLeftRadius,
			widthToken: root.getPropertyValue("--border-width").trim(),
			radiusToken: root.getPropertyValue("--radius-box").trim(),
			styleToken: root.getPropertyValue("--border-style").trim(),
			shadow: cs.boxShadow,
		};
	});
	expect(got.styleToken).toBe("dashed");
	expect(got.width, "the edge is --border-width").toBe(got.widthToken);
	expect(got.styles, "the edge is --border-style all round").toEqual(Array(4).fill(got.styleToken));
	expect(got.colour, "the edge is --border-color").toBe(got.edge);
	expect(got.radius, "the corner is --radius-box").toBe(got.radiusToken);
	// The panel ring under the edge (--shadow-panel).
	expect(got.shadow).not.toBe("none");
});

test("an element carrying a palette re-derives the tokens in scope", async ({ page }) => {
	// ThemePage (the catalogue's preset gallery) sets the three colours and
	// data-palette on a wrapper; every derived token (the page colour, the
	// edge, the washes) is declared on [data-palette] too, so it re-resolves.
	await page.goto("/design-system/");
	const pages = await page.evaluate(() =>
		Array.from(document.querySelectorAll<HTMLElement>(".ds-theme-page[data-palette]")).map((el) => ({
			bg: getComputedStyle(el).backgroundColor,
			edge: getComputedStyle(el).borderTopColor,
		})),
	);
	expect(pages.map((p) => p.bg)).toEqual((["paper", "night", "sky", "matcha"] as const).map((n) => rgb(PRESETS[n].paper)));
	expect(new Set(pages.map((p) => p.edge)).size).toBe(4);
});

test("a dark paper flips what the dark theme used to set, in CSS alone", async ({ page }) => {
	// The lightness switch (theme.css): the ink's pole is black on a light
	// paper and white on a dark one, with no attribute or script deciding.
	const pole = () =>
		page.evaluate(() => {
			const probe = document.createElement("span");
			probe.style.color = "var(--pole-ink)";
			document.body.append(probe);
			const c = getComputedStyle(probe).color;
			probe.remove();
			return c;
		});
	await page.goto("/txt/");
	expect(await pole()).toMatch(/^oklch\(0 /);
	await page.evaluate((t) => {
		for (const [k, v] of Object.entries(t)) document.documentElement.style.setProperty(k, v);
	}, { "--theme-paper": JAZZ.paper, "--theme-ink": JAZZ.ink, "--theme-accent": JAZZ.accent });
	expect(await pole()).toMatch(/^oklch\(1 /);
});
