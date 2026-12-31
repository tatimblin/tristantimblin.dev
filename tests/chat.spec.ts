import { readFileSync } from "node:fs";
import { CARDS } from "@whois/chat-protocol/cards";
import { FIXTURES, VARIANTS } from "@whois/chat-protocol/cards/fixtures";
import { encodeEvent, type AskEvent } from "@whois/chat-protocol/events";
import { upgradeWidget } from "@whois/chat-protocol/parts/upgrade";
import { theme, themeData } from "@whois/chat-protocol/cards/theme";
import { PRESETS, themeVars } from "@whois/chat-protocol/theme";
import { test, expect, type Page } from "./fixtures/test";

/**
 * THE CHAT TRANSCRIPT, at / (src/pages/index.astro, src/chat/). The opening is
 * built into the page. Every question goes to the stub /ask Worker that
 * playwright.config.ts starts (worker/evals/stub.ts, the AI off): the
 * Worker's own request handling on the site's data, so the suggestions
 * answer and a typed question says the AI isn't on. The page is pointed at
 * it with `window.__chatAskUrl` (read only under automation). A test that
 * scripts an answer routes it, with events that must pass the protocol's
 * checkEvent. The Spotify feed (worker/src/sources/spotify.ts's
 * SPOTIFY_SSE_URL) is refused, so nothing here reaches the network.
 */

const SSE = "https://spotify-stream-player-j2yxapx3oa-uk.a.run.app/**";
/** The stub Worker (PW_STUB_PORT, as playwright.config.ts starts it). */
const ASK = `http://127.0.0.1:${process.env.PW_STUB_PORT ?? 8797}`;

const log = (page: Page) => page.locator("#chat-log");
const input = (page: Page) => page.getByRole("textbox", { name: "Ask Tristan a question" });
const turns = (page: Page) => log(page).locator(".chat-turn");
/** A widget's card: a figure named by its title. */
const widget = (page: Page, title: string | RegExp = /^bay wheels/) => log(page).getByRole("figure", { name: title });

/** The newest written post in the index (not the unlisted about-me post). */
const latestPost = () => {
	const index = JSON.parse(readFileSync("src/data/posts.json", "utf8")) as { kind: string; slug: string; number: string; title: string; date: string; url: string; unlisted?: true }[];
	return index.filter((e) => e.kind === "txt" && !e.unlisted).sort((a, b) => (a.date < b.date ? 1 : -1))[0]!;
};
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** The chat's address, the home page, with nothing after it. */
const HOME = /^https?:\/\/[^/]+\/$/;

/** The opening's suggestions bar: in the page's HTML (index.astro). */
const suggestBar = (page: Page) => page.getByRole("navigation", { name: "Suggested questions" });
/** The client is in (src/chat/client.ts marks the form). */
const started = (page: Page) => expect(page.locator("#chat-form")).toHaveAttribute("data-ready", "", { timeout: 15_000 });

/** Opens the chat (/) and waits for it to start: the client in, the log not
 *  busy. */
async function open(page: Page) {
	await page.route(SSE, (route) => route.abort());
	await page.goto("/");
	await started(page);
	await expect(log(page)).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
}

/** The site header under `scope`: its top padding, its height, and the
 *  height global.css states for it (--site-header-h). */
const headerBar = (page: Page, scope: string) =>
	page.locator(`${scope} .site-header`).evaluate((el) => {
		const probe = document.createElement("div");
		probe.style.cssText = "position:absolute;visibility:hidden;height:var(--site-header-h)";
		document.body.append(probe);
		const stated = probe.getBoundingClientRect().height;
		probe.remove();
		return { pad: getComputedStyle(el).paddingTop, height: el.getBoundingClientRect().height, stated };
	});

/** Follows a link to `href` as a click on one would: the site's router
 *  takes it, as it takes a card's. */
const follow = (page: Page, href: string) =>
	page.evaluate((href) => {
		const a = Object.assign(document.createElement("a"), { href });
		document.body.append(a);
		a.click();
		a.remove();
	}, href);

/** Events as the Worker's NDJSON body, each checked as the Worker checks
 *  it (checkEvent throws on one the protocol doesn't allow). */
const ndjson = (events: object[]) => events.map((e) => encodeEvent(e as AskEvent)).join("");

const SUGGEST = { type: "suggest", id: "s1", items: [{ id: "rides.lifetime", label: "how far have you biked?", action: { type: "ask", prompt: "how far have you biked?" } }] };

const STAT = { name: "bike", title: "bay wheels · lifetime", value: 40, display: "40", unit: "mi", items: [{ label: "rides", value: "12" }] };

/** An answer that streams: a repeated text id, a tool going running → done,
 *  and a widget. */
const STREAM = [
	{ type: "start", v: 2, id: "m1" },
	{ type: "tool", id: "c1", name: "rides", args: { verb: "stats", by: "day" }, state: "running" },
	{ type: "text", id: "t1", delta: "I rode " },
	{ type: "text", id: "t1", delta: "40 miles " },
	{ type: "text", id: "t1", delta: "this year." },
	{ type: "tool", id: "c1", name: "rides", args: { verb: "stats", by: "day" }, state: "done" },
	// The Worker sends the tools' card@1: a stat@1's data, upgraded as a kept one is.
	upgradeWidget({ type: "widget", id: "w1", tool: "c1", kind: "stat", v: 1, status: "ready", data: STAT, text: "bay wheels · lifetime: 40 mi" }),
	{ type: "done" },
];

/** Scripts the stub Worker's answers: `events` (or a raw body) for /ask. */
async function stubWorker(page: Page, ask: object[] | string) {
	await page.route((url) => url.origin === ASK && url.pathname === "/ask", (route) =>
		route.fulfill({ contentType: "application/x-ndjson", body: typeof ask === "string" ? ask : ndjson(ask) }),
	);
}

/** The music suggestion's answer, held open for a few seconds: its tool
 *  line running while a long reply types out. Other questions go on to the
 *  stub. */
async function slowMusic(page: Page) {
	const q = "what are you listening to?";
	const body = ndjson([
		{ type: "start", v: 2, id: "m1" },
		{ type: "tool", id: "c1", name: "now_playing", args: {}, state: "running" },
		{ type: "text", id: "t1", delta: Array.from({ length: 400 }, () => "la").join(" ") },
		{ type: "tool", id: "c1", name: "now_playing", args: {}, state: "done" },
		{ type: "done" },
	]);
	await page.route(
		(url) => url.origin === ASK && url.pathname === "/ask",
		(route) => ((route.request().postDataJSON() as { q?: string } | null)?.q === q ? route.fulfill({ contentType: "application/x-ndjson", body }) : route.fallback()),
	);
}

/** Asks `q` at the prompt line. */
async function askTyped(page: Page, q: string) {
	await input(page).fill(q);
	await input(page).press("Enter");
}

/** A day-by-day list, as the bike capability draws it: a range a missed night folded into, and a detail. */
const LIST = {
	name: "bike",
	title: "bay wheels · last 7 days",
	items: [
		{ label: "Dec 6", value: "·" },
		{ label: "Dec 7–8", value: "5.3 mi", detail: "2 days" },
		{ label: "Dec 10", value: "14.7 mi", detail: "the long way round" },
		{ label: "Dec 12", value: "4.2 mi" },
	],
	caption: "23 mi in all",
};
const LIST_STREAM = [
	{ type: "start", v: 2, id: "m1" },
	{ type: "tool", id: "c1", name: "rides", args: { verb: "stats", by: "day" }, state: "running" },
	{ type: "tool", id: "c1", name: "rides", args: { verb: "stats", by: "day" }, state: "done" },
	{ type: "text", id: "t1", delta: "A week of rides." },
	upgradeWidget({ type: "widget", id: "w1", tool: "c1", kind: "list", v: 1, status: "ready", data: LIST, text: "bay wheels · last 7 days: 23 mi" }),
	{ type: "done" },
];

/** The films seen lately, as the movies tool draws them: a card of rows,
 *  their posters on TMDB's image CDN (answered by tests/fixtures/test.ts
 *  with a stub poster, never TMDB); and an old film@1, as a stored session
 *  replays it. */
const FILMS = VARIANTS["card@1"].moviesList;
const FILM = FIXTURES["film@1"].full;

test.describe("the chat (/)", () => {
	test.beforeEach(async ({ page }) => {
		await page.addInitScript((url) => ((window as { __chatAskUrl?: string }).__chatAskUrl = url), ASK);
	});

	test("shows one watercolor a day, in turn, by the date in San Francisco", async ({ page }) => {
		// 4 AM UTC on the 19th is still the 18th in San Francisco.
		for (const [at, id] of [["2026-12-19T04:00:00Z", "first-watercolor"], ["2026-12-19T20:00:00Z", "second-watercolor"], ["2026-12-20T20:00:00Z", "third-watercolor"], ["2026-12-21T20:00:00Z", "first-watercolor"]]) {
			await page.clock.setFixedTime(new Date(at));
			await open(page);
			await expect(page.locator(".chat-art picture:not([hidden])")).toHaveAttribute("data-painting", id);
			await expect(page.locator(`.chat-art [data-painting="${id}"] img`)).toBeVisible();
		}
	});

	test("opens with the intro, the prompt line and the suggestions, and an empty log", async ({ page }) => {
		await open(page);
		await expect(page.getByRole("heading", { level: 1 })).toHaveText("Tristan & other stories");
		await expect(page.locator(".chat-about")).toContainText("Hi, I'm Tristan, an engineer at Amazon working on physical networking.");
		await expect(page.locator(".chat-about")).toContainText("Outside work I draw and paint, and lately write stories. [more]");
		await expect(page.locator(".chat-about").getByRole("link", { name: "[more]" })).toHaveAttribute("href", "/about/");
		// The login banner: tight rows, its links, and a last login a day and a bit ago.
		const motd = page.locator(".chat-motd");
		await expect(motd.getByRole("link")).toHaveText(["/txt", "github.com/tatimblin"]);
		await expect(motd.getByRole("link", { name: "/txt" })).toHaveAttribute("href", "/txt/");
		await expect(motd).toContainText(/Last login: \w{3}, \w{3} \d{1,2}, \d{2}:\d{2} from the Mission/);
		expect((await motd.textContent())!.split("\n").filter((l) => !l.trim())).toEqual([]);
		// The art is one of Tristan's watercolors, and a click on it focuses the prompt line.
		// Through astro:assets: AVIF first, a WebP <img>, its 200px-wide box set.
		const shown = page.locator(".chat-art picture:not([hidden])");
		await expect(shown).toHaveCount(1);
		await expect(shown.locator("source")).toHaveAttribute("type", "image/avif");
		await expect(shown.locator("img")).toHaveAttribute("src", /\.webp$/);
		await expect(shown.locator("img")).toHaveAttribute("width", "200");
		await expect(shown.locator("img")).toBeVisible();
		await page.locator(".chat-art").click();
		await expect(input(page)).toBeFocused();
		// The site header, first in the page: home and the nav. The log starts empty.
		const header = page.locator(".chat-page > .site-header");
		await expect(header.getByRole("link", { name: "tristantimblin.dev" })).toHaveAttribute("href", "/");
		await expect(header.getByRole("navigation", { name: "Primary" }).getByRole("link")).toHaveText(["Writing", "About Me"]);
		await expect(page.getByRole("log", { name: "Conversation" })).toBeAttached();
		await expect(turns(page)).toHaveCount(0);
		const suggestions = suggestBar(page).getByRole("button");
		await expect(suggestions).toHaveText(["how far have you biked?", "what are you listening to?", "what do you do?", "what movie are you seeing next?", "what have you written lately?"]);
		await expect(input(page)).toBeVisible();
		// The live prompt, two lines as Powerlevel10k's lean prompt: who and
		// where, the time; then ❯ and the line.
		await expect(page.locator(".chat-form .chat-prompt")).toHaveText("❯");
		await expect(page.locator(".chat-status-line")).toContainText(/^guest@tristan\s*~\/chat.*\d{2}:\d{2}$/);
		// The live prompt is the scrollback's last line: under the log.
		const [logBox, formBox] = [await log(page).boundingBox(), await page.locator("#chat-form").boundingBox()];
		expect(formBox!.y).toBeGreaterThanOrEqual(logBox!.y + logBox!.height);
	});

	test("'what do you do?' reads the unlisted about-me post: its line, linked to its page", async ({ page, request }) => {
		await open(page);
		await page.locator("#chat-suggest button", { hasText: "what do you do?" }).click();
		const card = widget(page, "writing");
		await expect(card).toBeVisible({ timeout: 15_000 });
		await expect(turns(page).nth(0).locator(".chat-text").last()).toHaveText("I'm a software engineer, an American computer programmer and human-computer interaction engineer.");
		const href = await card.getByRole("link").first().getAttribute("href");
		expect(href).toMatch(/^\/txt\/about-me\/\?q=.+#work-and-jobs$/);
		expect((await request.get("/txt/about-me/")).status()).toBe(200);
	});

	test("the posts suggestion lists the latest posts, each linking a page the site builds", async ({ page, request }) => {
		await open(page);
		await page.locator("#chat-suggest button", { hasText: "what have you written lately?" }).click();
		const card = widget(page, "writing · latest");
		await expect(card).toBeVisible({ timeout: 15_000 });
		const links = card.getByRole("link");
		await expect(links).toHaveCount(3);
		const index = JSON.parse(readFileSync("src/data/posts.json", "utf8")) as { title: string; url: string }[];
		for (const href of await links.evaluateAll((as) => as.map((a) => a.getAttribute("href")!))) {
			// A post opens in the sheet over the chat (/txt/<slug>/), a demo
			// on its own page.
			const sheet = /^\/txt\/[a-z0-9-]+\/$/.test(href);
			if (!sheet) expect(new URL(href).origin).toBe("https://tristantimblin.dev");
			const path = sheet ? href : new URL(href).pathname;
			expect(index.some((e) => e.url === path)).toBe(true);
			// The same path on this build is a real page.
			expect((await request.get(path)).status()).toBe(200);
		}
		await expect(turns(page).nth(0).locator(".chat-text").last()).toContainText("My latest posts and demos are");
	});

	test("the latest post, read: a writing card with its opening, its title a real link to the post's sheet", async ({ page }) => {
		await open(page);
		// A template question (offered as a follow-up to the latest post):
		// answered for free, no Worker.
		await askTyped(page, "what's your latest post about?");
		const latest = latestPost();
		const card = widget(page, /^writing$/);
		await expect(card).toBeVisible({ timeout: 15_000 });
		await expect(card.locator("blockquote")).toHaveCount(1);
		await expect(card.locator("blockquote")).not.toBeEmpty();
		// The post's sheet over the chat, at its opening line.
		const link = card.getByRole("link", { name: latest.title, exact: true });
		await expect(link).toHaveAttribute("href", new RegExp(`^/txt/${latest.slug}/\\?q=.+`));
		await expect(link).not.toHaveAttribute("target", /.+/);
		await expect(turns(page).nth(0).locator(".chat-text").last()).toContainText(`"${latest.title}" opens: "`);
	});

	test("every passage the chat can quote links to a section the built post has", async ({ request }) => {
		const index = JSON.parse(readFileSync("src/data/posts.json", "utf8")) as { url: string; passages: { anchor?: string }[] }[];
		let checked = 0;
		for (const e of index) {
			const anchors = [...new Set(e.passages.flatMap((p) => (p.anchor ? [p.anchor] : [])))];
			if (!anchors.length) continue;
			const html = await (await request.get(e.url)).text();
			for (const a of anchors) {
				expect([e.url, a, html.includes(` id="${a}"`)]).toEqual([e.url, a, true]);
				checked++;
			}
		}
		expect(checked).toBeGreaterThan(10);
	});

	test("a typed answer's follow-ups replace the suggestions", async ({ page }) => {
		const FOLLOWUPS = [
			{ type: "start", v: 2, id: "m1" },
			{ type: "text", id: "t1", delta: "I rode 40 miles." },
			{
				type: "suggest",
				id: "s1",
				items: [
					{ id: "rides.month:1", label: "how much did you ride in October 2026?", action: { type: "ask", prompt: "how much did you ride in October 2026?" } },
					{ id: "rides.lifetime", label: "how far have you biked?", action: { type: "ask", prompt: "how far have you biked?" } },
				],
			},
			{ type: "done" },
		];
		await stubWorker(page, FOLLOWUPS);
		await open(page);
		await askTyped(page, "how much in november?");
		await expect(page.locator("#chat-suggest button")).toHaveText(["how much did you ride in October 2026?", "how far have you biked?"]);
	});

	test("a limit (today's budget spent) shows plainly, with the suggestions still there to click", async ({ page }) => {
		const SPENT = "I've used up today's thinking budget. Try a suggestion, or come back tomorrow.";
		await stubWorker(page, [
			{ type: "start", v: 2, id: "m1" },
			{ type: "limit", reason: "budget", text: SPENT },
			{ type: "suggest", id: "s1", items: [{ id: "rides.lifetime", label: "how far have you biked?", action: { type: "ask", prompt: "how far have you biked?" } }] },
			{ type: "done" },
		]);
		await open(page);
		await askTyped(page, "what's your favourite film?");
		await expect(turns(page).nth(0).locator(".chat-text")).toHaveText(SPENT);
		await expect(log(page)).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
		await expect(page.locator("#chat-suggest button")).toHaveText(["how far have you biked?"]);
	});

	test("a suggestion draws the rides widget", async ({ page }) => {
		await open(page);
		await page.locator("#chat-suggest button", { hasText: "how far have you biked?" }).click();
		await expect(turns(page).nth(0).locator(".chat-question")).toHaveText("how far have you biked?");
		const box = widget(page, "bay wheels · lifetime");
		await expect(box).toBeVisible({ timeout: 15_000 });
		await expect(box.locator(".ds-figure")).toHaveText(/^[\d,.]+ mi$/);
		await expect(box.getByRole("listitem")).toHaveText([/^rides\s+[\d,]+$/, /^average\s+[\d.]+ mph$/]);
		await expect(log(page).locator(".chat-tool").first()).toHaveText(/^▸ rides\(/);
	});

	test("the year in music, typed: free, the wrapped card with its top artist, song and album", async ({ page }) => {
		await open(page);
		await input(page).fill("what did you listen to this year?");
		await input(page).press("Enter");
		const card = widget(page, /^spotify · (?:\d{4} wrapped|since )/);
		await expect(card).toBeVisible({ timeout: 15_000 });
		await expect(card).toHaveAttribute("data-kind", "card@1");
		await expect(log(page).locator(".chat-tool").first()).toHaveText(/^▸ music_wrapped\(/);
		await expect(card.locator(".ds-figure")).toHaveText(/^[\d,]+ min$/);
		// The top artist, song and album: a square picture each, the title linked to Spotify, its plays.
		const rows = card.locator(".chat-rows.is-images .chat-rows__row");
		await expect(rows.locator(".chat-rows__detail")).toHaveText([/^top artist$/, /^top song · \S/, /^top album · \S/]);
		await expect(rows.locator(".chat-rows__value")).toHaveText([/^[\d,]+ plays$/, /^[\d,]+ plays$/, /^[\d,]+ plays$/]);
		for (const row of await rows.all()) {
			await expect(row.getByRole("link")).toHaveAttribute("href", /^https:\/\/open\.spotify\.com\//);
			const box = (await row.locator("img").boundingBox())!;
			expect(Math.round(box.width)).toBe(36);
			expect(Math.round(box.height)).toBe(36);
		}
		await expect(card).toContainText("late nights:");
		// The template's words, not the model's (the stub's AI is off).
		await expect(turns(page).nth(0).locator(".chat-text").last()).toContainText(/my top artist (?:is|was) /);
	});

	test("how's the gym going, typed: free, the figure, then four weeks a row each in squares", async ({ page }) => {
		await open(page);
		await input(page).fill("how's the gym going?");
		await input(page).press("Enter");
		const card = widget(page, /^gym · worked lately/);
		await expect(card).toBeVisible({ timeout: 15_000 });
		await expect(card).toHaveAttribute("data-kind", "card@1");
		await expect(card.getByRole("img", { name: /^Muscle figure/ })).toBeVisible();
		const cal = widget(page, /^gym · last 4 weeks/);
		await expect(cal).toHaveAttribute("data-kind", "card@1");
		const grid = cal.getByRole("img", { name: /^\d+ trained/ });
		await expect(grid.locator(".chat-cal__row")).toHaveCount(5);
		await expect(grid.locator(".chat-cal__row").first()).toHaveText("MTWTFSS");
		// The heads sit over their cells: Monday's head and the first row's Monday share a left edge.
		const head = await grid.locator(".chat-cal__row").nth(0).locator(".chat-cal__cell").first().boundingBox();
		const day = await grid.locator(".chat-cal__row").nth(1).locator(".chat-cal__cell").first().boundingBox();
		expect(Math.abs(head!.x - day!.x)).toBeLessThan(0.5);
		await expect(cal).toContainText("weeks on plan");
		await expect(turns(page).nth(0).locator(".chat-text").last()).not.toContainText(/sore/i);
	});

	test("what have you shipped, typed: free, each project's latest release, dated and linked to it", async ({ page }) => {
		await open(page);
		await input(page).fill("what have you shipped lately?");
		await input(page).press("Enter");
		const card = widget(page, /^GitHub · releases/);
		await expect(card).toBeVisible({ timeout: 15_000 });
		await expect(card).toHaveAttribute("data-kind", "card@1");
		// dotgrid has two in the log: the older one stays off the card.
		const dotgrid = card.getByRole("link", { name: /^dotgrid/ });
		await expect(dotgrid).toHaveCount(1);
		await expect(card).toContainText(/[A-Z][a-z]{2} \d{1,2}/);
		await expect(dotgrid).toHaveAttribute("href", "https://github.com/tatimblin/dotgrid/releases/tag/v0.1.6");
		await expect(card).toContainText("v0.15.2");
		await expect(card).not.toContainText("sonos-sdk-v0.15.2");
	});

	test("a lift, typed: free, the muscle figure lit with its estimated max and line", async ({ page }) => {
		await open(page);
		await input(page).fill("what's your bench?");
		await input(page).press("Enter");
		const card = widget(page, /^gym · bench press/);
		await expect(card).toBeVisible({ timeout: 15_000 });
		await expect(card).toHaveAttribute("data-kind", "card@1");
		await expect(log(page).locator(".chat-tool").first()).toHaveText(/^▸ lifting\(/);
		await expect(card.getByRole("img", { name: /^Muscle figure, worked: chest/ })).toBeVisible();
		await expect(card.locator(".ds-figure")).toHaveText(/^\d+ lb$/);
		await expect(card).toContainText("best set");
		// The template's one line, not the model's (the stub's AI is off).
		await expect(turns(page).nth(0).locator(".chat-text").last()).toHaveText(/^Estimated \d+ lb, from \d+ for \d+\.$/);
	});

	test("today's workout, typed: free, the weekday's usual as the figure, never as done", async ({ page }) => {
		await open(page);
		await input(page).fill("what are you doing at the gym today?");
		await input(page).press("Enter");
		const last = turns(page).nth(0).locator(".chat-text").last();
		// The stand-in trains Tuesday, Wednesday, Thursday and Saturday; Sunday and Monday are rest.
		const day = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", weekday: "long" }).format(new Date());
		if (day === "Sunday" || day === "Monday") return void (await expect(last).toHaveText("Rest day today.", { timeout: 15_000 }));
		if (day === "Friday") return void (await expect(last).toHaveText("I don't have a usual Friday workout yet.", { timeout: 15_000 }));
		const card = widget(page, new RegExp(`^gym · ${day.toLowerCase()}s · `));
		await expect(card).toBeVisible({ timeout: 15_000 });
		await expect(card).toHaveAttribute("data-kind", "card@1");
		await expect(card).toContainText("usually");
		await expect(card).not.toContainText("just finished");
		await expect(last).toHaveText(new RegExp(`^${day}s are usually .+\\.$`));
	});

	test("keyboard only: Tab to the prompt line, type, Enter", async ({ page }) => {
		await open(page);
		// From the top of the page, as a keyboard user arrives.
		await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
		for (let i = 0; i < 24 && !(await input(page).evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
		await expect(input(page)).toBeFocused();
		await page.keyboard.type("who made you");
		await page.keyboard.press("Enter");
		await expect(turns(page).nth(0).locator(".chat-question")).toHaveText("who made you");
		await expect(turns(page).nth(0).locator(".chat-answer")).toContainText("it isn't switched on yet", { timeout: 15_000 });
		await expect(log(page)).toHaveAttribute("aria-busy", "false");
		await expect(input(page)).toBeFocused();
		await expect(input(page)).toHaveValue("");
		// ↑ brings the question back.
		await page.keyboard.press("ArrowUp");
		await expect(input(page)).toHaveValue("who made you");
	});

	test("help draws the topics tree: a list, each topic's question a button that asks it", async ({ page }) => {
		await open(page);
		await input(page).fill("help");
		await input(page).press("Enter");
		await expect(log(page)).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
		const tree = log(page).locator(".chat-topics");
		await expect(tree).toBeVisible();
		// No 404 on help, no heading, and the names aren't links.
		await expect(tree.locator(".chat-topics__404")).toHaveCount(0);
		await expect(log(page).locator(".th")).toHaveCount(0);
		const list = tree.getByRole("list", { name: "what I know so far" });
		await expect(list.getByRole("listitem")).toHaveCount(9);
		await expect(list.getByRole("button")).toHaveCount(9);
		await expect(tree.locator(".chat-topics__name").first()).toHaveText("rides:");
		await expect(tree.locator(".chat-topics__progress")).toContainText("uploading · 8 things so far, plus the paint");
		// No chip repeats a row's question: only "what do you do?", the
		// opening's one that isn't a row (the about-me post has none).
		await expect(suggestBar(page).getByRole("button")).toHaveText(["what do you do?"]);
		// A screen reader hears the words, not the tree's drawing.
		for (const sel of [".chat-topics__glyph", ".chat-topics__emoji", ".chat-topics__bar", ".chat-topics__root"])
			for (const n of await tree.locator(sel).all()) await expect(n).toHaveAttribute("aria-hidden", "true");
		await list.getByRole("button", { name: "how far have you biked?" }).click();
		await expect(turns(page).nth(1).locator(".chat-question")).toHaveText("how far have you biked?");
		await expect(widget(page)).toBeVisible({ timeout: 15_000 });
	});

	test("[more] ends the intro's last line, on its baseline", async ({ page }) => {
		await page.setViewportSize({ width: 1440, height: 900 });
		await open(page);
		const [line, more] = await page.locator(".chat-about").evaluate((p) => {
			const text = p.querySelector("wobble-text")!.firstChild!;
			const range = document.createRange();
			range.setStart(text, text.textContent!.trimEnd().length - 1);
			range.setEnd(text, text.textContent!.trimEnd().length);
			const box = (r: DOMRect) => ({ top: Math.round(r.top), bottom: Math.round(r.bottom), right: Math.round(r.right), left: Math.round(r.left) });
			return [box(range.getBoundingClientRect()), box(p.querySelector(".chat-more")!.getBoundingClientRect())];
		});
		expect(more.bottom).toBe(line.bottom);
		expect(more.top).toBe(line.top);
		expect(more.left).toBeGreaterThan(line.right);
	});

	test("on a short phone the opening loads at the top, the art in view and no site header", async ({ page }) => {
		await page.setViewportSize({ width: 390, height: 600 });
		await open(page);
		expect(await page.evaluate(() => document.documentElement.scrollHeight > innerHeight)).toBe(true);
		expect(await page.evaluate(() => scrollY)).toBe(0);
		// A phone has no bar: the intro links to /txt and /about itself.
		await expect(page.locator(".chat-page > .site-header")).toBeHidden();
		await expect(page.locator(".chat-art")).toBeInViewport();
		// The window resizing (a toolbar collapsing) doesn't scroll to the end.
		await page.mouse.wheel(0, 20);
		await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0);
		const y = await page.evaluate(() => scrollY);
		await page.setViewportSize({ width: 390, height: 640 });
		await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
		expect(await page.evaluate(() => scrollY)).toBeLessThanOrEqual(y);
	});

	test("on a wide window the site header is quiet: its links in the faintest ink, the bar the site's height", async ({ page }) => {
		await open(page);
		const header = page.locator(".chat-page > .site-header");
		await expect(header).toBeVisible();
		const [ink, faint] = await header.evaluate((el) => {
			const probe = document.createElement("span");
			probe.style.color = "var(--text-tertiary)";
			el.append(probe);
			const out = [getComputedStyle(el.querySelector(".site-header__link")!).color, getComputedStyle(probe).color];
			probe.remove();
			return out;
		});
		expect(ink).toBe(faint);
		const bar = await headerBar(page, ".chat-page");
		expect(Math.abs(bar.height - bar.stated)).toBeLessThanOrEqual(0.5);
	});

	test("the topics tree reads at 390px with no sideways scroll", async ({ page }) => {
		await page.setViewportSize({ width: 390, height: 844 });
		await open(page);
		await input(page).fill("help");
		await input(page).press("Enter");
		await expect(log(page).locator(".chat-topics")).toBeVisible({ timeout: 15_000 });
		const overflow = await page.evaluate(() => ({
			page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
			past: [...document.querySelectorAll<HTMLElement>(".chat-topics, .chat-topics *")].filter((n) => n.getBoundingClientRect().right > innerWidth).map((n) => `${n.localName}.${n.className}`),
		}));
		expect(overflow).toEqual({ page: 0, past: [] });
	});

	test("the Worker's stream updates in place by id", async ({ page }) => {
		// Lines the page must ignore: not JSON, and a type it doesn't know.
		await stubWorker(page, ndjson(STREAM).replace("\n", '\nnot json\n{"type":"sparkle","id":"x1"}\n'));
		await open(page);
		// Count every node each id puts into the answer, from here on.
		await page.evaluate(() => {
			const added: Record<string, number> = {};
			(window as { __added?: Record<string, number> }).__added = added;
			new MutationObserver((records) => {
				for (const r of records)
					for (const n of r.addedNodes) if (n instanceof HTMLElement && n.dataset.id) added[n.dataset.id] = (added[n.dataset.id] ?? 0) + 1;
			}).observe(document.getElementById("chat-log")!, { childList: true, subtree: true });
		});
		await input(page).fill("how far have you biked?");
		await input(page).press("Enter");
		const answer = turns(page).nth(0).locator(".chat-answer");
		await expect(log(page)).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });

		// One paragraph for t1, its deltas joined.
		await expect(answer.locator('[data-id="t1"]')).toHaveCount(1);
		await expect(answer.locator('[data-id="t1"]')).toHaveText("I rode 40 miles this year.");
		// One tool line, now done.
		await expect(answer.locator('[data-id="c1"]')).toHaveCount(1);
		await expect(answer.locator('[data-id="c1"]')).toHaveText("▸ rides(verb: stats, by: day)");
		await expect(answer.locator('[data-id="c1"]')).toHaveAttribute("data-state", "done");
		// One widget, after the text it came after.
		const widget = answer.locator('[data-id="w1"]');
		await expect(widget).toHaveCount(1);
		await expect(widget.getByRole("figure", { name: "bay wheels · lifetime" })).toBeVisible();
		await expect(widget.locator(".ds-figure")).toHaveText("40 mi");
		await expect(widget.getByRole("listitem")).toHaveText(["rides 12"]);
		expect(await answer.locator(":scope > [data-id]").evaluateAll((ns) => ns.map((n) => (n as HTMLElement).dataset.id))).toEqual(["c1", "t1", "w1"]);
		// Nothing for the unknown type or the bad line.
		await expect(answer.locator('[data-id="x1"]')).toHaveCount(0);
		await expect(answer).not.toContainText("not json");

		const added = await page.evaluate(() => (window as { __added?: Record<string, number> }).__added!);
		// The paragraph and the tool line were each added once and updated in
		// place.
		expect(added).toMatchObject({ t1: 1, c1: 1, w1: 1 });
	});

	test("reads at 390px wide with no sideways scroll", async ({ page }) => {
		await page.setViewportSize({ width: 390, height: 844 });
		await open(page);
		// Every frame, how far anything pokes past the column sideways.
		await page.evaluate(() => {
			const w = window as { __wide?: number };
			w.__wide = 0;
			const scroller = document.getElementById("chat-scroll")!;
			const tick = () => {
				w.__wide = Math.max(w.__wide!, scroller.scrollWidth - scroller.clientWidth, document.documentElement.scrollWidth - document.documentElement.clientWidth);
				requestAnimationFrame(tick);
			};
			requestAnimationFrame(tick);
		});
		await page.locator("#chat-suggest button", { hasText: "how far have you biked?" }).click();
		await expect(widget(page)).toBeVisible({ timeout: 15_000 });
		await expect(log(page)).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
		expect(await page.evaluate(() => (window as { __wide?: number }).__wide!)).toBe(0);
		const overflow = await page.evaluate(() => {
			const scroller = document.getElementById("chat-scroll")!;
			return {
				page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
				column: scroller.scrollWidth - scroller.clientWidth,
				// Any text or box that runs past the viewport's right edge.
				past: [...document.querySelectorAll<HTMLElement>(".chat-text, .chat-tool, .chat-echo, .th, .chat-widget, .chat-widget *")]
					.filter((n) => n.getBoundingClientRect().right > innerWidth)
					.map((n) => `${n.localName}.${n.className}`),
			};
		});
		expect(overflow).toEqual({ page: 0, column: 0, past: [] });
		// The answer's text wrapped onto more than one line rather than running on.
		const text = log(page).locator(".chat-turn").nth(0).locator(".chat-text").first();
		const lines = await text.evaluate((p) => Math.round(p.getBoundingClientRect().height / parseFloat(getComputedStyle(p).lineHeight)));
		expect(lines).toBeGreaterThan(1);
	});

	test("the suggestions are out of sight while an answer comes in, so it doesn't push them about, and back where it ended", async ({ page }) => {
		await slowMusic(page);
		await open(page);
		await suggestBar(page).getByRole("button", { name: "what are you listening to?" }).click();
		await expect(turns(page).nth(0).locator('.chat-tool[data-state="running"]')).toBeVisible({ timeout: 5_000 });
		// Hidden, it's out of the accessibility tree too: found by its id.
		await expect(page.locator("#chat-suggest")).toHaveCSS("visibility", "hidden");
		await expect(log(page)).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
		await expect(page.locator("#chat-suggest")).toHaveCSS("visibility", "visible");
		await expect(suggestBar(page).getByRole("button").first()).toBeVisible();
	});

	test("a running answer shows its dots and hides the next prompt; text typed meanwhile runs next", async ({ page }) => {
		await slowMusic(page);
		await open(page);
		await page.locator("#chat-suggest button", { hasText: "what are you listening to?" }).click();
		const tool = turns(page).nth(0).locator('.chat-tool[data-state="running"]');
		await expect(tool).toBeVisible({ timeout: 5_000 });
		expect(await tool.evaluate((n) => getComputedStyle(n, "::after").content)).toMatch(/^"(\.\.\.|…)"/);
		await expect(log(page)).toHaveAttribute("aria-busy", "true");
		// The next prompt is clear (a terminal's, while it runs), in place.
		await expect(page.locator(".chat-form")).toHaveCSS("opacity", "0");
		// The prompt line still takes typing, and Enter queues the question:
		// off the line, onto the "next" line over it.
		await input(page).focus();
		await page.keyboard.type("who made you");
		await page.keyboard.press("Enter");
		await expect(input(page)).toHaveValue("");
		await expect(page.locator(".chat-form")).toHaveClass(/is-queued/);
		await expect(page.locator(".chat-queued")).toBeVisible();
		await expect(page.locator(".chat-queued-q")).toHaveText("who made you");
		await expect(input(page)).toHaveAccessibleDescription("Asked next: who made you");
		await expect(turns(page)).toHaveCount(1);
		// When the answer ends, the queued question is asked.
		await expect(turns(page).nth(1).locator(".chat-question")).toHaveText("who made you", { timeout: 15_000 });
		await expect(turns(page).nth(1).locator(".chat-answer")).toContainText("it isn't switched on yet", { timeout: 15_000 });
		await expect(log(page)).toHaveAttribute("aria-busy", "false");
		await expect(page.locator(".chat-form")).toHaveCSS("opacity", "1");
		await expect(input(page)).toHaveValue("");
		await expect(page.locator(".chat-form")).not.toHaveClass(/is-queued/);
		await expect(page.locator(".chat-queued")).toBeHidden();
		// No dots once it's over.
		expect(await turns(page).nth(0).locator(".chat-answer").evaluate((n) => getComputedStyle(n, "::after").content)).toBe("none");
	});

	test("type-ahead: five quick questions, only the last queued runs, nothing joined, history clean", async ({ page }) => {
		await slowMusic(page);
		await open(page);
		await page.locator("#chat-suggest button", { hasText: "what are you listening to?" }).click();
		await expect(turns(page).nth(0).locator('.chat-tool[data-state="running"]')).toBeVisible({ timeout: 5_000 });
		await input(page).focus();
		for (const n of [1, 2, 3, 4, 5]) {
			await page.keyboard.type(`question ${n}`);
			await page.keyboard.press("Enter");
			await expect(input(page)).toHaveValue("");
			await expect(page.locator(".chat-queued-q")).toHaveText(`question ${n}`);
		}
		// Typed after the last Enter: a draft, left on the line.
		await page.keyboard.type("draft");
		await expect(turns(page).nth(1).locator(".chat-question")).toHaveText("question 5", { timeout: 15_000 });
		await expect(log(page)).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
		await expect(turns(page)).toHaveCount(2);
		await expect(input(page)).toHaveValue("draft");
		// The history: each question once, as it was asked.
		await input(page).fill("");
		const walked: string[] = [];
		for (let i = 0; i < 4; i++) {
			await page.keyboard.press("ArrowUp");
			walked.push(await input(page).inputValue());
		}
		expect(walked).toEqual(["question 5", "what are you listening to?", "what are you listening to?", "what are you listening to?"]);
	});

	test("type-ahead: Escape, Backspace on an empty line and the cancel button drop the queued question", async ({ page }) => {
		await slowMusic(page);
		await open(page);
		await page.locator("#chat-suggest button", { hasText: "what are you listening to?" }).click();
		await expect(turns(page).nth(0).locator('.chat-tool[data-state="running"]')).toBeVisible({ timeout: 5_000 });
		await input(page).focus();
		const queued = page.locator(".chat-queued");
		await page.keyboard.type("one");
		await page.keyboard.press("Enter");
		await expect(queued).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(queued).toBeHidden();
		await page.keyboard.type("two");
		await page.keyboard.press("Enter");
		await page.keyboard.type("x");
		await page.keyboard.press("Backspace");
		await expect(queued).toBeVisible();
		await page.keyboard.press("Backspace");
		await expect(queued).toBeHidden();
		await page.keyboard.type("three");
		await page.keyboard.press("Enter");
		await page.getByRole("button", { name: "Cancel the queued question" }).click();
		await expect(queued).toBeHidden();
		await expect(input(page)).toBeFocused();
		await expect(log(page)).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
		await expect(turns(page)).toHaveCount(1);
	});

	test("after a mouse click on a suggestion the prompt line takes the focus back; after Enter on one, the redrawn bar never strands it", async ({ page }) => {
		await open(page);
		await page.locator("#chat-suggest button", { hasText: "how far have you biked?" }).click();
		await expect(widget(page)).toBeVisible({ timeout: 15_000 });
		await expect(log(page)).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
		await expect(input(page)).toBeFocused();
		const work = page.locator("#chat-suggest button", { hasText: "what do you do?" });
		await work.focus();
		await page.keyboard.press("Enter");
		await expect(turns(page)).toHaveCount(2);
		await expect(log(page)).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
		// The bar moved on without it: the focus goes to the prompt line, not the page.
		await expect(page.locator("#chat-suggest button", { hasText: "what do you do?" })).toHaveCount(0);
		await expect(input(page)).toBeFocused();
	});

	test("the page's controls wear the DS focus ring; prose keeps a reading measure", async ({ page }) => {
		await open(page);
		const chip = page.locator("#chat-suggest button", { hasText: "what do you do?" });
		await page.keyboard.press("Tab");
		await chip.focus();
		const ring = await chip.evaluate((b) => ({ style: getComputedStyle(b).outlineStyle, width: getComputedStyle(b).outlineWidth }));
		expect(ring).toEqual({ style: "solid", width: "2px" });
		await page.locator("#chat-suggest button", { hasText: "how far have you biked?" }).click();
		await expect(log(page)).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
		const text = log(page).locator(".chat-text").first();
		expect(await text.evaluate((p) => getComputedStyle(p).maxWidth)).not.toBe("none");
	});

	test("a question cut at the limit says so under the prompt line, until it's shorter or asked", async ({ page }) => {
		await open(page);
		const note = page.locator(".chat-limit");
		await expect(note).toHaveAttribute("aria-live", "polite");
		await input(page).focus();
		await page.keyboard.insertText("x".repeat(250));
		await expect(input(page)).toHaveValue("x".repeat(200));
		await expect(note).toHaveText("questions stop at 200 characters");
		await page.keyboard.press("Backspace");
		await expect(note).toBeEmpty();
		await page.keyboard.insertText("yy");
		await expect(note).toHaveText("questions stop at 200 characters");
		await page.keyboard.press("Enter");
		await expect(note).toBeEmpty();
		await expect(note).toBeHidden();
	});

	/** Asks two suggestions, then shrinks the window to `height`: the column
	 *  stays at its bottom, the prompt line in view (it sticks to the top of
	 *  the column once the intro scrolls away). */
	async function shrinks(page: Page, width: number, height: number) {
		await open(page);
		for (const q of ["how far have you biked?", "what do you do?"]) {
			await page.locator("#chat-suggest button", { hasText: q }).click();
			await expect(log(page)).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
		}
		await page.setViewportSize({ width, height });
		await expect
			.poll(() =>
				page.evaluate(() => {
					const s = document.scrollingElement!;
					return s.scrollHeight - s.scrollTop - s.clientHeight;
				}),
			)
			.toBeLessThan(2);
		await expect(input(page)).toBeInViewport();
	}

	test("a visitor at the bottom stays there when the window shrinks", async ({ page }) => {
		await page.setViewportSize({ width: 1280, height: 900 });
		await shrinks(page, 1280, 420);
	});

	test("with the Worker down, a question is told the server couldn't be reached", async ({ page }) => {
		await page.route(`${ASK}/**`, (route) => route.abort());
		await open(page);
		await askTyped(page, "who are you");
		const answer = turns(page).nth(0).locator(".chat-answer");
		await expect(answer).toHaveText("I couldn't reach my server just now. Try again in a minute.", { timeout: 15_000 });
		// The suggestions stay, and ask the Worker again.
		await page.locator("#chat-suggest button", { hasText: "how far have you biked?" }).click();
		await expect(turns(page).nth(1).locator(".chat-answer")).toHaveText("I couldn't reach my server just now. Try again in a minute.", { timeout: 15_000 });
	});

	test("the status region says each finished answer once, without its tool lines", async ({ page }) => {
		await stubWorker(page, STREAM);
		await open(page);
		await expect(page.getByRole("log", { name: "Conversation" })).toHaveAttribute("aria-live", "off");
		await page.evaluate(() => {
			const said: string[] = [];
			(window as { __said?: string[] }).__said = said;
			const status = document.getElementById("chat-status")!;
			new MutationObserver(() => status.textContent && said.push(status.textContent)).observe(status, { childList: true, characterData: true, subtree: true });
		});
		await askTyped(page, "how far have you biked?");
		await expect(log(page)).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
		await expect(page.getByRole("status")).toHaveText("Tristan: I rode 40 miles this year. bay wheels · lifetime: 40 mi.");
		await page.waitForTimeout(300);
		expect(await page.evaluate(() => (window as { __said?: string[] }).__said)).toEqual(["Tristan: I rode 40 miles this year. bay wheels · lifetime: 40 mi."]);
	});

	test("an answer can be the card alone: no words, the card, and the prompt back", async ({ page }) => {
		await stubWorker(page, STREAM.filter((e) => e.type !== "text"));
		await open(page);
		await askTyped(page, "how far have you biked?");
		await expect(log(page)).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
		await expect(log(page).getByText("bay wheels · lifetime")).toBeVisible();
		await expect(page.getByRole("status")).toHaveText("Tristan: bay wheels · lifetime: 40 mi.");
		await expect(page.locator(".chat-input")).toBeEditable();
	});

	test("a hanging Worker: the page gives up within seconds, says so, and tries again on the next question", async ({ page }) => {
		const asked: string[] = [];
		// Never answered.
		await page.route(`${ASK}/**`, (route) => void asked.push(route.request().url()));
		await open(page);
		const ask = async (q: string) => {
			const t0 = Date.now();
			await page.locator("#chat-suggest button", { hasText: q }).click();
			await expect(log(page)).toHaveAttribute("aria-busy", "false", { timeout: 8_000 });
			return Date.now() - t0;
		};
		expect(await ask("how far have you biked?")).toBeLessThan(7_000);
		expect(await ask("what do you do?")).toBeLessThan(7_000);
		expect(asked).toHaveLength(2);
		await expect(log(page).locator(".chat-answer").filter({ hasText: "I couldn't reach my server just now." })).toHaveCount(2);
	});

	test("a stream that ends without done shows as broken off", async ({ page }) => {
		const cut = ndjson(STREAM.slice(0, 3)) + '{"type":"text","id":"t1","del';
		await stubWorker(page, cut);
		await open(page);
		await askTyped(page, "how far have you biked?");
		const answer = turns(page).nth(0).locator(".chat-answer");
		await expect(answer.locator(".chat-note")).toHaveText("(the answer broke off)", { timeout: 15_000 });
		await expect(answer.locator('[data-id="t1"]')).toHaveText("I rode ");
		await expect(log(page)).toHaveAttribute("aria-busy", "false");
	});

	test("a count draws as a figure: the record and its unit, the figures, the window across years", async ({ page }) => {
		await page.setViewportSize({ width: 390, height: 844 });
		const data = VARIANTS["tally@1"].softballRecord;
		const text = CARDS.get("tally@1")!.text(data as never);
		await stubWorker(page, [
			{ type: "start", v: 2, id: "m1" },
			{ type: "tool", id: "c1", name: "softball", args: { view: "record" }, state: "done" },
			upgradeWidget({ type: "widget", id: "w1", tool: "c1", kind: "tally", v: 1, status: "ready", data, text }),
			{ type: "done" },
		]);
		await open(page);
		await askTyped(page, "what's your softball record?");
		const card = widget(page, data.title);
		await expect(card).toBeVisible({ timeout: 15_000 });
		await expect(card).toHaveAttribute("data-kind", "card@1");
		await expect(card.locator(".ds-figure")).toHaveText("58–27–1 record");
		await expect(card.locator(".chat-rows > li")).toHaveText([/^seasons\s+11$/, /^title\s+1$/, /^finals\s+7$/, /^run differential\s+\+450$/]);
		await expect(card).toContainText("Jun 7, 2022 – Dec 15, 2026");
		expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
	});

	// The chat's 440px column, and a phone's (375px wide, a 359px column).
	for (const viewport of [{ width: 1280, height: 900 }, { width: 375, height: 812 }])
		test(`the films seen lately draw as one card at ${viewport.width}px: a 2:3 poster a row, sized before it loads, an empty slot for none; no sideways scroll`, async ({ page }) => {
			await page.setViewportSize(viewport);
			// w3 is raw: a poster that isn't https is no event a Worker may send
			// (checkEvent refuses it), and the page draws the card's text instead.
			const http = structuredClone(FILMS);
			http.parts[0]!.rows[0]!.media!.src = "http://image.tmdb.org/t/p/w185/x.jpg";
			await stubWorker(
				page,
				ndjson([
					{ type: "start", v: 2, id: "m1" },
					{ type: "tool", id: "c1", name: "movies", args: { verb: "list" }, state: "done" },
					{ type: "widget", id: "w1", tool: "c1", kind: "card", v: 1, status: "ready", data: FILMS, text: CARDS.get("card@1")!.text(FILMS) },
					upgradeWidget({ type: "widget", id: "w2", tool: "c1", kind: "film", v: 1, status: "ready", data: FILM, text: CARDS.get("film@1")!.text(FILM) }),
				]) +
					`${JSON.stringify({ type: "widget", id: "w3", tool: "c1", kind: "card", v: 1, status: "ready", data: http, text: "AMC · seen: in words" })}\n` +
					ndjson([{ type: "done" }]),
			);
			await open(page);
			await askTyped(page, "what have you seen recently?");
			const slot = (id: string) => log(page).locator(`[data-id="${id}"]`).getByRole("figure");
			const card = slot("w1");
			await expect(card).toBeVisible({ timeout: 15_000 });
			await expect(card).toHaveAccessibleName(FILMS.title);
			// Decorative: the title beside it names the film.
			const imgs = card.locator("img.chat-rows__media");
			await expect(imgs).toHaveCount(2);
			await expect(card.locator("span.chat-rows__media[aria-hidden=true]")).toHaveCount(1);
			const img = imgs.first();
			await expect(img).toHaveAttribute("alt", "");
			await expect(img).toHaveAttribute("src", FILMS.parts[0]!.rows[0]!.media!.src);
			await expect(img).toHaveAttribute("loading", "lazy");
			await expect(img).toHaveAttribute("width", "36");
			await expect(img).toHaveAttribute("height", "54");
			await expect(card.getByRole("link", { name: /You Can See Everything/ })).toHaveAttribute("target", "_blank");
			// Its size is set before it loads (no shift when it does), and is 2:3 whatever its pixels.
			const empty = (await card.locator("span.chat-rows__media").boundingBox())!;
			await expect.poll(() => img.evaluate((n: HTMLImageElement) => n.complete && n.naturalWidth > 0)).toBe(true);
			const box = (await img.boundingBox())!;
			expect([Math.round(box.width), Math.round(box.height)]).toEqual([36, 54]);
			expect([Math.round(empty.width), Math.round(empty.height)]).toEqual([36, 54]);
			// An old film@1 (a stored session): one row, its poster large.
			const large = slot("w2").locator("img.chat-rows__media");
			await expect(large).toHaveAttribute("width", "144");
			expect(Math.round((await large.boundingBox())!.width)).toBe(144);
			// A poster that isn't https fails the card's schema: its text instead.
			await expect(slot("w3")).toHaveCount(0);
			await expect(log(page).getByText("AMC · seen: in words")).toBeVisible();
			expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
		});

	for (const width of [1280, 390]) {
		test(`a list's values line up (${width}px)`, async ({ page }) => {
			await page.setViewportSize({ width, height: 844 });
			await stubWorker(page, LIST_STREAM);
			await open(page);
			await askTyped(page, "how did you ride this week?");
			const box = widget(page, "bay wheels · last 7 days");
			await expect(box).toBeVisible({ timeout: 15_000 });
			const rows = box.getByRole("listitem");
			await expect(rows).toHaveText([/^Dec 6\s+·$/, /^Dec 7–8\s+2 days\s+5\.3 mi$/, /^Dec 10\s+the long way round\s+14\.7 mi$/, /^Dec 12\s+4\.2 mi$/]);
			const rights = await rows.locator(".chat-rows__value").evaluateAll((ns) => ns.map((n) => Math.round(n.getBoundingClientRect().right)));
			expect(rights).toHaveLength(4);
			expect(new Set(rights).size).toBe(1);
			// The details start in one column too, the range's "2 days" with them.
			const details = await rows.locator(".chat-rows__detail").evaluateAll((ns) => ns.map((n) => Math.round(n.getBoundingClientRect().left)));
			expect(details).toHaveLength(2);
			expect(new Set(details).size).toBe(1);
			const lefts = await rows.locator(".chat-rows__title").evaluateAll((ns) => ns.map((n) => Math.round(n.getBoundingClientRect().left)));
			expect(new Set(lefts).size).toBe(1);
			expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
		});
	}

	test("names: suggestions, figures, speakers and new-tab links", async ({ page }) => {
		const linked = { ...STAT, href: "https://example.com/rides" };
		await stubWorker(page, [
			{ type: "start", v: 2, id: "m1" },
			{ type: "text", id: "t1", delta: "Here." },
			upgradeWidget({ type: "widget", id: "w1", kind: "stat", v: 1, status: "ready", data: linked, text: "bay wheels · lifetime: 40 mi" }),
			SUGGEST,
			{ type: "done" },
		]);
		await open(page);
		await askTyped(page, "how far have you biked?");
		await expect(log(page)).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
		await expect(page.getByRole("navigation", { name: "Suggested questions" }).getByRole("button")).toHaveAccessibleName("how far have you biked?");
		const turn = turns(page).nth(0);
		await expect(turn.getByRole("figure", { name: "bay wheels · lifetime" })).toBeVisible();
		await expect(turn.getByRole("link", { name: "40 mi (opens in a new tab)" })).toBeVisible();
		const tree = await turn.ariaSnapshot();
		expect(tree).toContain("You asked:");
		expect(tree).toContain("how far have you biked?");
		expect(tree).toContain("Tristan:");
		expect(await page.getByRole("navigation", { name: "Suggested questions" }).ariaSnapshot()).not.toContain("$");
	});

	test.describe("on a touch screen", () => {
		test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

		test("the echoed questions and the input are body size; the status line is the small one", async ({ page }) => {
			await open(page);
			await input(page).fill("help");
			await input(page).press("Enter");
			await expect(log(page).locator(".chat-echo")).toBeVisible({ timeout: 15_000 });
			const sizes = await page.evaluate(() =>
				[".chat-echo", ".chat-echo .chat-prompt", ".chat-form .chat-prompt", ".chat-input", ".chat-status-line"].map((sel) => getComputedStyle(document.querySelector(sel)!).fontSize),
			);
			expect(sizes).toEqual(["12px", "12px", "12px", "12px", "11px"]);
		});

		test("a visitor at the bottom stays there when the window shrinks", async ({ page }) => {
			await shrinks(page, 390, 460);
		});

		test("no writing tray at the foot: the column keeps no room for one, typing or not", async ({ page }) => {
			await open(page);
			await expect(page.getByRole("link", { name: /^Open the writing/ })).toHaveCount(0);
			const padded = () => page.locator(".chat-page").evaluate((el) => getComputedStyle(el).paddingBottom);
			expect(await padded()).toBe("0px");
			await input(page).focus();
			expect(await padded()).toBe("0px");
		});

		test("a suggestion's bar redrawn: focus lands on the new bar, never the page, and the prompt line stays unfocused", async ({ page }) => {
			await open(page);
			const bike = page.locator("#chat-suggest button", { hasText: "how far have you biked?" });
			// By key: the first new suggestion.
			await bike.focus();
			await page.keyboard.press("Enter");
			await expect(widget(page)).toBeVisible({ timeout: 15_000 });
			await expect(log(page)).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
			await expect(page.locator("#chat-suggest button").first()).toBeFocused();
			// By tap: the bar itself.
			await page.locator("#chat-suggest button", { hasText: "what do you do?" }).tap();
			await expect(turns(page)).toHaveCount(2);
			await expect(log(page)).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
			const focused = await page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName);
			expect(["chat-suggest", "BUTTON"]).toContain(focused);
			await expect(input(page)).not.toBeFocused();
		});
	});

	test("a conversation is its session: the first answer names it, each POST after carries it, a reload replays it, clear leaves it", async ({ page }) => {
		const bodies: { q?: string; session?: string; state?: unknown }[] = [];
		const tags = new Set<string>();
		page.on("request", (r) => {
			if (r.url() !== `${ASK}/ask`) return;
			// Every question carries the page's tag (a new one per load); the rest is checked below.
			const { from, ...rest } = r.postDataJSON() as { q?: string; session?: string; from: string };
			tags.add(from);
			bodies.push(rest);
		});
		await open(page);
		const ready = () => expect(log(page)).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });

		// The first question: no session yet; the answer names one, and the address takes it.
		await page.locator("#chat-suggest button", { hasText: "how far have you biked?" }).click();
		await expect(widget(page)).toBeVisible({ timeout: 15_000 });
		await ready();
		expect(bodies[0]).toEqual({ q: "how far have you biked?" });
		await expect(page).toHaveURL(/\/\?s=[A-Za-z0-9_-]{22}$/);
		const id = new URL(page.url()).searchParams.get("s");
		// The page keeps no conversation of its own.
		expect(await page.evaluate(() => sessionStorage.getItem("chat-state"))).toBeNull();

		// The next carries the session, and never a state.
		await askTyped(page, "and this week?");
		await expect(turns(page)).toHaveCount(2);
		await ready();
		expect(bodies[1]).toEqual({ q: "and this week?", session: id });

		// A reload replays the conversation from the session, then carries on in it.
		await page.reload();
		await expect(turns(page)).toHaveCount(2, { timeout: 15_000 });
		await expect(turns(page).first().locator(".chat-question")).toHaveText("how far have you biked?");
		await expect(widget(page)).toBeVisible();
		await ready();
		await askTyped(page, "and the week before?");
		await expect(turns(page)).toHaveCount(3, { timeout: 15_000 });
		await ready();
		expect(bodies.at(-1)).toEqual({ q: "and the week before?", session: id });

		// clear: the screen, and the session; nothing is asked, and the next question starts a new one.
		const asked = bodies.length;
		await askTyped(page, "clear");
		await expect(turns(page)).toHaveCount(0);
		await expect(page.locator("#chat-status")).toHaveText(/Cleared/);
		await expect(page).toHaveURL(HOME);
		expect(bodies).toHaveLength(asked);
		await askTyped(page, "hello again");
		await expect(turns(page)).toHaveCount(1);
		await ready();
		expect(bodies.at(-1)).toEqual({ q: "hello again" });
		// One tag before the reload, another after it, each a short base64url one.
		expect(tags.size).toBe(2);
		for (const t of tags) expect(t).toMatch(/^[A-Za-z0-9_-]{16}$/);
		await expect(page).toHaveURL(/\/\?s=[A-Za-z0-9_-]{22}$/);
		expect(new URL(page.url()).searchParams.get("s")).not.toBe(id);
	});

	test("a new tab starts a new conversation: no session, an empty log", async ({ page, context }) => {
		await open(page);
		await page.locator("#chat-suggest button", { hasText: "how far have you biked?" }).click();
		await expect(page).toHaveURL(/\?s=/, { timeout: 15_000 });
		const other = await context.newPage();
		await other.addInitScript((url) => ((window as { __chatAskUrl?: string }).__chatAskUrl = url), ASK);
		await other.route(SSE, (route) => route.abort());
		const asked = other.waitForRequest((r) => r.url() === `${ASK}/ask`);
		await other.goto("/");
		await expect(turns(other)).toHaveCount(0);
		await other.locator("#chat-suggest button", { hasText: "how far have you biked?" }).click();
		expect((await asked).postDataJSON()).toEqual({ q: "how far have you biked?", from: expect.stringMatching(/^[A-Za-z0-9_-]{16}$/) });
	});

	test("publishes the posts index the /ask Worker reads, as in src/data", async ({ request }) => {
		const posts = await request.get("/chat-data/posts.json");
		expect(posts.status()).toBe(200);
		expect(posts.headers()["content-type"]).toContain("application/json");
		expect(await posts.text()).toBe(readFileSync("src/data/posts.json", "utf8"));
	});

	// READING A POST FROM A QUOTE CARD (src/chat/sheet.ts, page.ts, tray.ts):
	// the card's link is the post's own page, /txt/<slug>/?q=<line>#<section>,
	// a client-side swap that dresses it as a sheet sliding up over the chat
	// (kept, dimmed, behind it), the line marked; Back is the chat as left.
	// Loaded directly, the same URL is the plain post.
	test.describe("a quote card's post, as a sheet over the chat", () => {
		/** A Worker answer: a writing card with a line of sub-human's How it's built, then
		 *  words long enough to still be typing when the card is clicked. */
		const LINE = "It runs as a Claude Code hooks module and adds a networking layer between sessions.";
		const POST = "Introducing sub-human: subagents, for humans";
		const WRITING_CARD = {
			name: "posts",
			title: "writing",
			rows: [{ title: POST, lead: "Oct 2026", date: "2026-10-13", href: "https://tristantimblin.dev/txt/subhumans/#how-its-built", slug: "subhumans", anchor: "how-its-built", line: LINE }],
		};
		const SHEET = `/txt/subhumans/?q=${encodeURIComponent(LINE)}#how-its-built`;
		const SHEET_URL = new RegExp(`/txt/subhumans/\\?q=${escapeRe(encodeURIComponent(LINE))}#how-its-built$`);
		const answer = (words: string) => [
			{ type: "start", v: 2, id: "m1" },
			{ type: "tool", id: "c1", name: "quote", args: {}, state: "done" },
			upgradeWidget({ type: "widget", id: "w1", tool: "c1", kind: "entries", v: 1, status: "ready", data: WRITING_CARD, text: `writing: ${POST} (Oct 2026): “${LINE}”` }),
			{ type: "text", id: "t1", delta: words, by: "model" },
			{ type: "state", id: "x1", state: { v: 4, issuedAt: 1, cid: "abcdefghijklmnop", turns: 1, transcript: [], sig: "A".repeat(43) } },
			{ type: "done" },
		];
		const card = (page: Page) => widget(page, /^writing$/);
		const cardLink = (page: Page) => card(page).getByRole("link", { name: POST, exact: true });
		/** The words the sheet marked, joined. */
		const marked = (page: Page) => page.evaluate(() => [...document.querySelectorAll("mark[data-chat-quote]")].map((m) => m.textContent).join("").replace(/\s+/g, " "));
		const sheet = (page: Page) => page.locator("[data-sheet]");
		const back = (page: Page) => page.getByRole("link", { name: "Back to the chat" });

		/** Opens the chat, then follows a link to `href` from it, as a card's. */
		async function fromChat(page: Page, href: string) {
			await open(page);
			await follow(page, href);
		}

		async function askForCard(page: Page, words = "That's the whole trick.") {
			await stubWorker(page, answer(words));
			await open(page);
			await askTyped(page, "how does sub-human work?");
			await expect(card(page)).toBeVisible({ timeout: 15_000 });
		}

		test("the card's link is the sheet's own same-origin URL", async ({ page }) => {
			await askForCard(page);
			await expect(cardLink(page)).toHaveAttribute("href", SHEET);
			await expect(cardLink(page)).not.toHaveAttribute("target", /.+/);
		});

		test("click: a client-side swap to the sheet, sliding up over the chat; the line marked; Back: the chat exactly as left", async ({ page }) => {
			await askForCard(page);
			await expect(log(page)).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
			const before = {
				log: await log(page).innerHTML(),
				suggest: await page.locator("#chat-suggest").innerHTML(),
				session: new URL(page.url()).searchParams.get("s"),
			};
			// Scroll the transcript off its bottom, so the scroll is worth restoring:
			// past the follow's slack (src/chat/follow.ts, 48px), where the chat
			// no longer follows the answer down. The page scrolls (the browser's
			// own scroll bar), not a box in it.
			const scrollTop = await page.evaluate(() => {
				const el = document.scrollingElement!;
				el.scrollTop = Math.max(0, el.scrollHeight - el.clientHeight - 120);
				return el.scrollTop;
			});
			// A marker on the window: a full page load would lose it. And a
			// watch for the sheet's own slide among the view transition's
			// animations.
			await page.evaluate(() => {
				const w = window as unknown as { __kept: boolean; __slides: string[] };
				w.__kept = true;
				w.__slides = [];
				const until = performance.now() + 3000;
				const poll = () => {
					for (const a of document.getAnimations()) {
						const name = `${(a.effect as KeyframeEffect | null)?.pseudoElement ?? ""} ${(a as CSSAnimation).animationName ?? ""}`;
						if (!w.__slides.includes(name)) w.__slides.push(name);
					}
					if (performance.now() < until) requestAnimationFrame(poll);
				};
				requestAnimationFrame(poll);
			});
			await cardLink(page).click();

			await expect(page).toHaveURL(SHEET_URL);
			await expect(sheet(page)).toBeVisible();
			expect(await page.evaluate(() => (window as unknown as { __kept?: boolean }).__kept)).toBe(true);
			await expect(page.locator("html")).toHaveAttribute("data-sheet-motion", "up");
			// The tray's own box moves, from the foot of the screen up to the inset.
			await expect.poll(() => page.evaluate(() => (window as unknown as { __slides: string[] }).__slides)).toContain("::view-transition-group(chat-sheet) -ua-view-transition-group-anim-chat-sheet");
			// The line, marked, in view in the sheet.
			await expect(page.locator("html")).toHaveAttribute("data-sheet-found", "found");
			expect(await marked(page)).toBe(LINE);
			await expect(page.locator("mark[data-chat-quote]").first()).toBeInViewport();
			// The chat stays behind the sheet: the same <main>, inert.
			await expect(page.locator("[data-sheet-backdrop] .chat-page")).toHaveCount(1);
			expect(await page.locator("[data-sheet-backdrop]").evaluate((el) => (el as HTMLElement).inert)).toBe(true);
			// The sheet's look: a gap over it, rounded top corners, a shadow.
			const look = await sheet(page).evaluate((el) => {
				const s = getComputedStyle(el);
				return { top: el.getBoundingClientRect().top, radius: s.borderTopLeftRadius, shadow: s.boxShadow };
			});
			expect(look.top).toBeGreaterThan(30);
			expect(look.radius).not.toBe("0px");
			expect(look.shadow).not.toBe("none");

			await page.goBack();
			await expect(page).toHaveURL(HOME);
			await expect(page.locator("html")).toHaveAttribute("data-sheet-motion", "down");
			await expect(sheet(page)).toHaveCount(0);
			await expect(card(page)).toBeVisible();
			expect(await page.evaluate(() => (window as unknown as { __kept?: boolean }).__kept)).toBe(true);
			expect(await log(page).innerHTML()).toBe(before.log);
			expect(await page.locator("#chat-suggest").innerHTML()).toBe(before.suggest);
			expect(new URL(page.url()).searchParams.get("s")).toBe(before.session);
			expect(await page.evaluate(() => document.scrollingElement!.scrollTop)).toBe(scrollTop);
			// Focus is back on the link that was followed; the chat still answers.
			await expect(cardLink(page)).toBeFocused();
			await expect(turns(page)).toHaveCount(1);
		});

		test("the sheet's ×, and Esc, go back to the chat; Forward comes back as the sheet", async ({ page }) => {
			await askForCard(page);
			await cardLink(page).click();
			await expect(sheet(page)).toBeVisible();
			await back(page).click();
			await expect(page).toHaveURL(HOME);
			await expect(card(page)).toBeVisible();

			await page.goForward();
			await expect(page).toHaveURL(SHEET_URL);
			await expect(page.locator("html")).toHaveAttribute("data-sheet-found", "found");
			expect(await marked(page)).toBe(LINE);
			await page.keyboard.press("Escape");
			await expect(page).toHaveURL(HOME);
			await expect(card(page)).toBeVisible();
		});

		test("on from the sheet to a tag page and Back: the sheet again, over the chat, its styles not doubled; Esc closes to the chat", async ({ page }) => {
			await askForCard(page);
			await cardLink(page).click();
			await expect(sheet(page)).toBeVisible();
			await sheet(page).locator('a[href^="/txt/tag/"]').first().click();
			await expect(page).toHaveURL(/\/txt\/tag\//);
			await page.goBack();
			await expect(page).toHaveURL(SHEET_URL);
			await expect(sheet(page)).toBeVisible();
			await expect(page.locator("[data-sheet-backdrop] .chat-page")).toHaveCount(1);
			const hrefs = await page.evaluate(() => [...document.querySelectorAll("link[rel=stylesheet]")].map((l) => l.getAttribute("href")));
			expect(new Set(hrefs).size).toBe(hrefs.length);
			await page.keyboard.press("Escape");
			await expect(page).toHaveURL(HOME);
			await expect(card(page)).toBeVisible();
		});

		test("a reply still typing when the card is clicked finishes while the post is read", async ({ page }) => {
			const long = Array.from({ length: 14 }, (_, i) => `Sentence ${i + 1} of a long answer, so it is still being typed out.`).join(" ");
			await askForCard(page, long);
			await expect(log(page)).toHaveAttribute("aria-busy", "true");
			await cardLink(page).click();
			await expect(sheet(page)).toBeVisible();
			await page.goBack();
			await expect(log(page)).toHaveAttribute("aria-busy", "false", { timeout: 20_000 });
			await expect(turns(page).last().locator(".chat-text").last()).toHaveText(long);
		});

		test("loaded directly (or reloaded) the link is the plain post: no sheet, no bar, nothing marked; on to the chat is no move down", async ({ page }) => {
			await page.route(SSE, (route) => route.abort());
			await page.goto(SHEET);
			await expect(page.getByRole("heading", { level: 1 })).toContainText("sub-human");
			await expect(sheet(page)).toHaveCount(0);
			await expect(page.locator("[data-sheet-bar]")).toHaveCount(0);
			await expect(page.locator("mark[data-chat-quote]")).toHaveCount(0);
			expect(await page.locator(".post-page").evaluate((el) => getComputedStyle(el).borderTopLeftRadius)).toBe("0px");
			await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", "https://tristantimblin.dev/txt/subhumans/");
			await expect(page.locator('meta[name="hit-path"]')).toHaveAttribute("content", "/txt/subhumans/");
			await page.reload();
			await expect(sheet(page)).toHaveCount(0);
			await follow(page, "/");
			await expect(page).toHaveURL(HOME);
			await expect(page.locator("html")).not.toHaveAttribute("data-sheet-motion", /.*/);
			await expect(suggestBar(page).getByRole("button").first()).toBeVisible({ timeout: 15_000 });
		});

		test("a line cut in the middle is still marked, piece by piece; one not there still lands at its section", async ({ page }) => {
			await fromChat(page, `/txt/subhumans/?q=${encodeURIComponent("It runs as a Claude Code hooks module … between sessions.")}#how-its-built`);
			await expect(page.locator("html")).toHaveAttribute("data-sheet-found", "found");
			expect(await marked(page)).toBe("It runs as a Claude Code hooks modulebetween sessions.");
			await page.keyboard.press("Escape");
			await expect(page).toHaveURL(HOME);
			await follow(page, `/txt/subhumans/?q=${encodeURIComponent("words this post never says anywhere")}#how-its-built`);
			await expect(page.locator("html")).toHaveAttribute("data-sheet-found", "section");
			await expect(page.locator("mark[data-chat-quote]")).toHaveCount(0);
		});

		test("nothing under /chat/ is in the sitemap", async ({ request }) => {
			const index = await (await request.get("/sitemap-index.xml")).text();
			const maps = [...index.matchAll(/<loc>https:\/\/tristantimblin\.dev(\/[^<]+)<\/loc>/g)].map((m) => m[1]!);
			expect(maps.length).toBeGreaterThan(0);
			const urls = (await Promise.all(maps.map(async (m) => (await request.get(m)).text()))).join("\n");
			expect(urls).toContain("https://tristantimblin.dev/txt/subhumans/");
			expect(urls).not.toContain("/chat/");
		});

		test("reduced motion: the sheet doesn't slide, and still arrives", async ({ page }) => {
			await page.emulateMedia({ reducedMotion: "reduce" });
			await askForCard(page);
			await cardLink(page).click();
			await expect(page.locator("html")).toHaveAttribute("data-sheet-found", "found");
			// The stylesheet's reduced-motion rule for the sheet's moves (in
			// whatever layer it sits): no animation at all.
			const still = await page.evaluate(() => {
				const walk = (rules: CSSRuleList): boolean =>
					[...rules].some(
						(r) =>
							(r instanceof CSSMediaRule &&
								r.conditionText.includes("prefers-reduced-motion") &&
								[...r.cssRules].some((x) => x instanceof CSSStyleRule && x.selectorText.includes("data-sheet-motion") && x.style.animationName === "none")) ||
							("cssRules" in r && walk((r as CSSGroupingRule).cssRules)),
					);
				return [...document.styleSheets].some((sheet) => {
					try {
						return walk(sheet.cssRules);
					} catch {
						return false;
					}
				});
			});
			expect(still).toBe(true);
			await page.goBack();
			await expect(card(page)).toBeVisible();
		});

		test("at 390px the sheet keeps the post's own width: no sideways scroll", async ({ page }) => {
			await page.setViewportSize({ width: 390, height: 844 });
			await askForCard(page);
			await cardLink(page).click();
			await expect(sheet(page)).toBeVisible();
			expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
			expect(await page.locator("[data-sheet-scroll]").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
		});
	});
	// THE WRITING TRAY (src/chat/sheet.ts, tray.ts, page.ts): closed, nothing
	// of it shows on the chat; open, the index (/txt/) and the posts picked
	// from it swap inside it; closed again, it goes back down off the
	// screen, the chat as left.
	test.describe("the writing tray", () => {
		const peekLink = (page: Page) => page.getByRole("link", { name: /^Open the writing/ });
		/** A link to the index, followed: the site's router takes it as it
		 *  takes a quote card's. */
		const toIndex = (page: Page) => follow(page, "/txt/");
		/** Back on the chat, the tray closed: no sheet, the prompt line there. */
		const closed = async (page: Page) => {
			await expect(sheet(page)).toHaveCount(0);
			await expect(page.locator("#chat-form")).toBeVisible();
		};
		const sheet = (page: Page) => page.locator("[data-sheet]");
		/** The index's most-read posts (TopPosts): plain links to posts. */
		const rows = (page: Page) => page.locator("[data-sheet] .top-post a[href]");
		const motion = (page: Page) => page.locator("html");
		const keep = (page: Page) => page.evaluate(() => ((window as unknown as { __kept: boolean }).__kept = true));
		const kept = (page: Page) => page.evaluate(() => (window as unknown as { __kept?: boolean }).__kept === true);
		/** The move to an open (or closed) tray is over: the new page is in, and
		 *  its view transition's pictures no longer cover it. */
		async function settled(page: Page, open: boolean) {
			await expect(sheet(page)).toHaveCount(open ? 1 : 0);
			await expect(page.locator("html")).not.toHaveAttribute("data-astro-transition", /.*/);
		}

		test("closed, nothing of it shows on the chat, at a desktop's width or a phone's", async ({ page }) => {
			for (const width of [1280, 390]) {
				await page.setViewportSize({ width, height: 844 });
				await open(page);
				await expect(peekLink(page)).toHaveCount(0);
				expect(await page.locator(".chat-page").evaluate((el) => getComputedStyle(el).paddingBottom)).toBe("0px");
				// Only its origin, an unseen line at the foot that the open tray rises from.
				const origin = page.locator("[data-tray-origin]");
				expect(await origin.evaluate((el) => getComputedStyle(el).viewTransitionName)).toBe("chat-sheet");
				expect((await origin.boundingBox())!.height).toBeLessThanOrEqual(1);
				expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
			}
		});

		test("open → the index; pick → the post, in the same sheet; Back → the index, then the chat as left", async ({ page }) => {
			await open(page);
			const before = await log(page).innerHTML();
			const bar = await headerBar(page, ".chat-page");
			await keep(page);
			await toIndex(page);
			await expect(page).toHaveURL(/\/txt\/$/);
			await expect(motion(page)).toHaveAttribute("data-sheet-motion", "up");
			await expect(sheet(page)).toBeVisible();
			// The site's own index, in the sheet: its heading and its stack,
			// not its header or footer (the sheet's bar stands in for them).
			await expect(sheet(page).getByRole("heading", { level: 1, name: "Writing" })).toBeVisible();
			await expect(sheet(page).locator("[data-stack]")).toBeVisible();
			await expect(sheet(page).locator(".site-header, .site-footer")).toHaveCount(0);
			await expect(rows(page).first()).toHaveAttribute("href", /^\/txt\/[a-z0-9-]+\/$/);
			// The chat stays behind it, kept and inert, its look on <html>.
			await expect(page.locator("[data-sheet-backdrop] .chat-page")).toHaveCount(1);
			await expect(page.locator("html")).toHaveAttribute("data-p10k-style", "lean");
			expect(await kept(page)).toBe(true);
			// Its header styled as it was.
			expect(await headerBar(page, "[data-sheet-backdrop]")).toEqual(bar);
			expect(bar.pad).toBe("16px");

			await rows(page).nth(1).click();
			await expect(page).toHaveURL(/\/txt\/[a-z0-9-]+\/$/);
			await expect(motion(page)).not.toHaveAttribute("data-sheet-motion", /.*/);
			await expect(sheet(page)).toHaveCount(1);
			await expect(sheet(page).locator(".post__prose")).toBeVisible();
			await expect(page.locator("[data-sheet-backdrop] .chat-page")).toHaveCount(1);
			expect(await kept(page)).toBe(true);

			// Back: the index, still in the sheet; Back again: the chat.
			await page.goBack();
			await expect(page).toHaveURL(/\/txt\/$/);
			await expect(sheet(page)).toHaveCount(1);
			await expect(page.locator("[data-sheet-backdrop] .chat-page")).toHaveCount(1);
			await page.goBack();
			await expect(page).toHaveURL(HOME);
			await expect(motion(page)).toHaveAttribute("data-sheet-motion", "down");
			await expect(sheet(page)).toHaveCount(0);
			await closed(page);
			await expect(page.locator("html")).toHaveAttribute("data-p10k-style", "lean");
			expect(await kept(page)).toBe(true);
			expect(await log(page).innerHTML()).toBe(before);
		});

		test("[more] opens /about in the tray over the chat; Esc closes to the chat as left", async ({ page }) => {
			await open(page);
			await keep(page);
			await page.locator(".chat-more").click();
			await expect(page).toHaveURL(/\/about\/$/);
			await settled(page, true);
			await expect(sheet(page).getByRole("heading", { level: 1, name: "About Me" })).toBeVisible();
			await expect(sheet(page).locator(".about__copy")).toBeVisible();
			await expect(sheet(page).locator(".site-header, .site-footer")).toHaveCount(0);
			await expect(page.locator("[data-sheet-backdrop] .chat-page")).toHaveCount(1);
			expect(await kept(page)).toBe(true);
			await page.keyboard.press("Escape");
			await expect(page).toHaveURL(HOME);
			await closed(page);
			expect(await kept(page)).toBe(true);
			// Loaded directly, it's the plain page.
			await page.goto("/about/");
			await expect(sheet(page)).toHaveCount(0);
			await expect(page.locator(".site-header")).toBeVisible();
		});

		test("a post picked from the index: × and Esc close to the chat as left", async ({ page }) => {
			await open(page);
			await keep(page);
			await toIndex(page);
			await expect(page).toHaveURL(/\/txt\/$/);
			await rows(page).first().click();
			await expect(page.locator(".post__prose")).toBeVisible();
			await page.getByRole("link", { name: "Back to the chat" }).click();
			await expect(page).toHaveURL(HOME);
			await closed(page);
			expect(await kept(page)).toBe(true);
			await expect(suggestBar(page).getByRole("button").first()).toBeVisible();
			await toIndex(page);
			await rows(page).first().click();
			await expect(page.locator(".post__prose")).toBeVisible();
			await page.keyboard.press("Escape");
			await expect(page).toHaveURL(HOME);
			expect(await kept(page)).toBe(true);
		});

		test("Esc, the scrim and a drag down close it", async ({ page }) => {
			await open(page);
			await toIndex(page);
			await expect(sheet(page)).toBeVisible();
			await page.keyboard.press("Escape");
			await expect(page).toHaveURL(HOME);
			await settled(page, false);

			await toIndex(page);
			await settled(page, true);

			// A tap on the scrim, above the tray.
			await page.mouse.click(10, 10);
			await expect(page).toHaveURL(HOME);
			await settled(page, false);

			// A drag down on the bar.
			await toIndex(page);
			await settled(page, true);
			const bar = (await page.locator("[data-sheet-bar]").boundingBox())!;
			await page.mouse.move(bar.x + bar.width / 2, bar.y + bar.height / 2);
			await page.mouse.down();
			await page.mouse.move(bar.x + bar.width / 2, bar.y + 200, { steps: 5 });
			await page.mouse.up();
			await expect(page).toHaveURL(HOME);
			await closed(page);
		});

		test("closes even before the arriving page's scripts have loaded (a slow network or runner)", async ({ page }) => {
			await open(page);
			// From here on, every script chunk comes late: the tray is on screen
			// well before its own page's script runs.
			await page.route(/\/_astro\/.*\.js$/, async (route) => {
				await new Promise((r) => setTimeout(r, 1500));
				await route.continue();
			});
			await toIndex(page);
			await expect(sheet(page)).toBeVisible();
			await page.keyboard.press("Escape");
			await expect(page).toHaveURL(HOME, { timeout: 3000 });
			await settled(page, false);
			await toIndex(page);
			await settled(page, true);
			await rows(page).first().click();
			await expect(page.locator(".post__prose")).toBeVisible();
			await page.getByRole("link", { name: "Back to the chat" }).click();
			await expect(page).toHaveURL(HOME, { timeout: 3000 });
			// Back, not a new entry: the history before the chat is the test's own start.
			await closed(page);
		});

		test("/txt/ loaded directly is the plain index: no sheet, its own header", async ({ page }) => {
			await page.goto("/txt/");
			await expect(page.locator("[data-stack]")).toBeVisible();
			await expect(sheet(page)).toHaveCount(0);
			await expect(page.locator(".site-header")).toBeVisible();
			await expect(page.locator('meta[name="hit-path"]')).toHaveAttribute("content", "/txt/");
		});

		test("reduced motion: the tray opens and closes, without moving", async ({ page }) => {
			await page.emulateMedia({ reducedMotion: "reduce" });
			await open(page);
			await toIndex(page);
			await expect(rows(page).first()).toBeVisible();
			const still = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--duration-settle").trim());
			expect(["0s", "0ms"]).toContain(still);
			await rows(page).first().click();
			await expect(page.locator(".post__prose")).toBeVisible();
			await page.keyboard.press("Escape");
			await expect(page).toHaveURL(HOME);
			await closed(page);
		});

		test("at 390px the index reads with no sideways scroll", async ({ page }) => {
			await page.setViewportSize({ width: 390, height: 844 });
			await open(page);
			await toIndex(page);
			await expect(rows(page).first()).toBeVisible();
			expect(await page.locator("[data-sheet-scroll]").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
		});
	});

	test.describe("the look and its session", () => {
		/** One of the theme's three colours as <html> computes it (set inline,
		 *  or the registered default: paper), as a hex. */
		const themeVar = (page: Page, name = "--theme-paper") =>
			page.locator("html").evaluate((el, n) => {
				const [r, g, b] = getComputedStyle(el).getPropertyValue(n).match(/\d+/g)!.map(Number);
				return `#${[r, g, b].map((c) => c!.toString(16).padStart(2, "0")).join("")}`;
			}, name);
		const themeCards = (page: Page) => log(page).locator('[data-kind="theme@2"]');
		const ready = (page: Page) => expect(log(page)).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });

		test("starts on paper; set_theme puts the page in night, gives it a link, and the link opens in night", async ({ page, browser }) => {
			await open(page);
			expect(await themeVar(page)).toBe(PRESETS.paper.paper);
			await askTyped(page, "theme night");
			const card = themeCards(page);
			await expect(card).toBeVisible({ timeout: 15_000 });
			// Active: its values are fields.
			await expect(card.locator(".chat-theme__name")).toHaveValue("night");
			await expect(card.getByRole("textbox", { name: "paper colour", exact: true })).toHaveValue(PRESETS.night.paper);
			await expect(card).toContainText("on this link for 24 hours");
			await expect(card.locator(".chat-theme__token")).toHaveText(["paper", "ink", "accent", "soft", "line", "prompt"]);
			expect(await themeVar(page)).toBe(PRESETS.night.paper);
			await expect(page).toHaveURL(/^https?:\/\/[^/]+\/\?s=[A-Za-z0-9_-]{22}$/);
			// The paper itself changed, from the tokens.
			await expect.poll(() => page.locator(".chat-page").evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(16, 19, 26)");
			// Someone else with the link sees it too.
			const other = await browser.newPage();
			await other.addInitScript((url) => ((window as { __chatAskUrl?: string }).__chatAskUrl = url), ASK);
			await other.goto(page.url());
			await expect.poll(() => themeVar(other), { timeout: 15_000 }).toBe(PRESETS.night.paper);
			await other.close();
		});

		test("the next question carries the session; clear leaves it: no ?s, and the look stays", async ({ page }) => {
			await open(page);
			const bodies: { session?: string }[] = [];
			page.on("request", (r) => {
				if (r.url() === `${ASK}/ask`) bodies.push(r.postDataJSON() as { session?: string });
			});
			await askTyped(page, "theme matcha");
			await expect.poll(() => themeVar(page), { timeout: 15_000 }).toBe(PRESETS.matcha.paper);
			await ready(page);
			const id = new URL(page.url()).searchParams.get("s");
			await askTyped(page, "reset the theme");
			await expect.poll(() => themeVar(page), { timeout: 15_000 }).toBe(PRESETS.paper.paper);
			await ready(page);
			expect(bodies[1]!.session).toBe(id);
			await askTyped(page, "theme sky");
			await expect.poll(() => themeVar(page), { timeout: 15_000 }).toBe(PRESETS.sky.paper);
			await ready(page);
			await askTyped(page, "clear");
			await expect(page).toHaveURL(HOME);
			expect(await themeVar(page)).toBe(PRESETS.sky.paper);
		});

		test("a link to a session that has expired (or never was) opens on paper, without the ?s", async ({ page }) => {
			await page.route(SSE, (route) => route.abort());
			await page.goto("/?s=AAAAAAAAAAAAAAAAAAAAAA");
			await expect(page).toHaveURL(HOME, { timeout: 15_000 });
			expect(await themeVar(page)).toBe(PRESETS.paper.paper);
		});

		test("a palette the model made: its colours on <html> and its card; a reload paints it before any script", async ({ page }) => {
			const latte = themeData({ name: "matcha latte", paper: "#eef0e2", ink: "#2a3122", accent: "#6f8f3a", prompt: "rainbow" });
			const q = "make it matcha latte";
			const body = ndjson([
				{ type: "start", v: 2, id: "m1" },
				{ type: "tool", id: "c1", name: "set_theme", args: {}, state: "done" },
				{ type: "widget", id: "w1", tool: "c1", kind: "theme", v: 2, status: "ready", data: latte, text: theme.make(latte).text },
				{ type: "done" },
			]);
			await page.route(
				(url) => url.origin === ASK && url.pathname === "/ask",
				(route) => ((route.request().postDataJSON() as { q?: string } | null)?.q === q ? route.fulfill({ contentType: "application/x-ndjson", body }) : route.fallback()),
			);
			await open(page);
			await askTyped(page, q);
			const card = themeCards(page);
			await expect(card).toBeVisible({ timeout: 15_000 });
			await expect(card.locator(".chat-theme__name")).toHaveValue("matcha latte");
			expect(await themeVar(page)).toBe("#eef0e2");
			expect(await themeVar(page, "--theme-accent")).toBe("#6f8f3a");
			// soft is mixed in CSS, as the card's hex says.
			expect(await page.locator(".chat-page").evaluate((el) => {
				const probe = document.createElement("span");
				probe.style.color = "var(--whisper-soft)";
				el.append(probe);
				const c = getComputedStyle(probe).color;
				probe.remove();
				return c;
			})).toMatch(/^(oklab|rgb)\(/);
			await expect(page.locator("html")).toHaveAttribute("data-p10k-style", "rainbow");
			// No flash: the pre-paint script has put it on by the time the
			// document is parsed, before the client runs.
			await page.reload({ waitUntil: "domcontentloaded" });
			expect(await themeVar(page)).toBe("#eef0e2");
			await expect(page.locator("html")).toHaveAttribute("data-p10k-style", "rainbow");
			// A saved value that isn't a hex is thrown out, for paper.
			await page.evaluate(() => localStorage.setItem("theme", JSON.stringify({ theme: { name: "red", paper: "red", ink: "#000000", accent: "#000000", prompt: "lean" } })));
			await page.reload({ waitUntil: "domcontentloaded" });
			expect(await themeVar(page)).toBe(PRESETS.paper.paper);
		});

		test("the active card edits in place: a hex kept with Enter shows at once, goes to the session, and survives a reload; a faint one snaps", async ({ page }) => {
			await open(page);
			await askTyped(page, "theme matcha");
			const card = themeCards(page);
			await expect(card).toHaveAttribute("data-state", "active", { timeout: 15_000 });
			await ready(page);
			const accent = card.getByRole("textbox", { name: "accent colour", exact: true });
			await expect(accent).toHaveValue(PRESETS.matcha.accent);
			const kept = page.waitForResponse((r) => r.url().endsWith("/theme") && r.request().method() === "PUT");
			await accent.fill("#AA3300");
			await accent.press("Enter");
			expect(await themeVar(page, "--theme-accent")).toBe("#aa3300");
			await expect(accent).toHaveValue("#aa3300");
			expect((await kept).status()).toBe(200);
			// Too faint on its paper: the ink snaps to the readable one, its grade with it.
			const ink = card.getByRole("textbox", { name: "ink colour", exact: true });
			const again = page.waitForResponse((r) => r.url().endsWith("/theme") && r.request().method() === "PUT");
			await ink.fill("eeeeee");
			await ink.press("Enter");
			await expect(ink).toHaveValue("#141414");
			await expect(card.locator('[data-token="ink"] .chat-theme__grade')).toHaveText(/AAA$/);
			// Esc puts a half-typed value back.
			await accent.fill("#12");
			await accent.press("Escape");
			await expect(accent).toHaveValue("#aa3300");
			await again;
			await page.reload();
			await expect.poll(() => themeVar(page, "--theme-accent"), { timeout: 15_000 }).toBe("#aa3300");
			expect(await themeVar(page, "--theme-ink")).toBe("#141414");
		});

		test("without a session, a prompt-only card keeps the page's colours; no card matches, so the newest takes the page's theme and is the one to edit", async ({ page }) => {
			const latte = themeData({ name: "matcha latte", paper: "#eef0e2", ink: "#2a3122", accent: "#6f8f3a", prompt: "lean" });
			const rainbow = { ...themeData({ ...PRESETS.paper, prompt: "rainbow" }), only: "prompt" as const };
			const answer = (data: object) =>
				ndjson([
					{ type: "start", v: 2, id: "m1" },
					{ type: "widget", id: "w1", kind: "theme", v: 2, status: "ready", data, text: theme.make(data as never).text },
					{ type: "done" },
				]);
			const bodies: Record<string, string> = { "make it matcha latte": answer(latte), "rainbow please": answer(rainbow) };
			await page.route(
				(url) => url.origin === ASK && url.pathname === "/ask",
				(route) => {
					const b = bodies[(route.request().postDataJSON() as { q?: string } | null)?.q ?? ""];
					return b ? route.fulfill({ contentType: "application/x-ndjson", body: b }) : route.fallback();
				},
			);
			await open(page);
			await askTyped(page, "make it matcha latte");
			await expect(themeCards(page)).toHaveCount(1, { timeout: 15_000 });
			await ready(page);
			await askTyped(page, "rainbow please");
			await expect(themeCards(page)).toHaveCount(2, { timeout: 15_000 });
			await expect(page.locator("html")).toHaveAttribute("data-p10k-style", "rainbow");
			expect(await themeVar(page)).toBe("#eef0e2");
			const [first, second] = [themeCards(page).first(), themeCards(page).last()];
			await expect(second).toHaveAttribute("data-state", "active");
			await expect(second.locator(".chat-theme__name")).toHaveValue("matcha latte");
			await expect(second.locator(".chat-theme__style")).toHaveText("rainbow");
			await expect(first).toHaveAttribute("data-state", "past");
		});

		test("a theme heard on the session's socket before its card is drawn doesn't become an older card's: the pink card stays pink", async ({ page }) => {
			const SID = "AAAAAAAAAAAAAAAAAAAAAA";
			const expiresAt = Date.now() + 86_400_000;
			const pink = themeData({ name: "pink", paper: "#fbe8ef", ink: "#3a1f2b", accent: "#d6336c", prompt: "lean" });
			const jazz = themeData({ name: "jazz", paper: "#14111c", ink: "#ece4d4", accent: "#d9a441", prompt: "rainbow" });
			const view = (t: object) => JSON.stringify({ type: "view", view: { theme: t }, expiresAt });
			const answer = (data: object) =>
				ndjson([
					{ type: "start", v: 2, id: "m1" },
					{ type: "session", id: "s1", session: SID, expiresAt },
					{ type: "widget", id: "w1", kind: "theme", v: 2, status: "ready", data, text: theme.make(data as never).text },
					{ type: "done" },
				]);
			let live: { send(m: string): void } | undefined;
			await page.routeWebSocket(/\/session\/[A-Za-z0-9_-]{22}\/live(\?|$)/, (ws) => {
				live = ws;
				ws.send(view(pink.theme));
			});
			await page.route(
				(url) => url.origin === ASK && url.pathname === `/session/${SID}`,
				(route) => route.fulfill({ contentType: "application/json", body: view(pink.theme) }),
			);
			await page.route(
				(url) => url.origin === ASK && url.pathname === "/ask",
				async (route) => {
					const q = (route.request().postDataJSON() as { q?: string } | null)?.q;
					if (q === "make it pink") return route.fulfill({ contentType: "application/x-ndjson", body: answer(pink) });
					if (q !== "now a jazz club") return route.fallback();
					// The Worker's change reaches the socket before the answer's card.
					live!.send(view(jazz.theme));
					await new Promise((r) => setTimeout(r, 400));
					return route.fulfill({ contentType: "application/x-ndjson", body: answer(jazz) });
				},
			);
			await open(page);
			await askTyped(page, "make it pink");
			await expect(themeCards(page)).toHaveCount(1, { timeout: 15_000 });
			await expect.poll(() => live !== undefined, { timeout: 15_000 }).toBe(true);
			await ready(page);
			await askTyped(page, "now a jazz club");
			await expect(themeCards(page)).toHaveCount(2, { timeout: 15_000 });
			const [first, second] = [themeCards(page).first(), themeCards(page).last()];
			await expect(second).toHaveAttribute("data-state", "active");
			await expect(first).toHaveAttribute("data-state", "past");
			await expect(first.locator(".chat-theme__name")).toHaveText("pink");
			await expect(first.locator('[data-token="paper"] .chat-theme__hex')).toHaveText("#fbe8ef");
			// Restore brings pink back, not what the socket brought.
			await first.getByRole("button", { name: "↺ restore" }).click();
			await expect.poll(() => themeVar(page)).toBe("#fbe8ef");
		});

		test("edits go to the session one request at a time, in order, and the last one is what's kept", async ({ page, request }) => {
			await open(page);
			await askTyped(page, "theme matcha");
			const card = themeCards(page);
			await expect(card).toHaveAttribute("data-state", "active", { timeout: 15_000 });
			await ready(page);
			let flying = 0;
			let most = 0;
			const sent: string[] = [];
			await page.route(
				(url) => url.origin === ASK && url.pathname.endsWith("/theme"),
				async (route) => {
					flying++;
					most = Math.max(most, flying);
					sent.push((route.request().postDataJSON() as { accent: string }).accent);
					const res = await route.fetch();
					await new Promise((r) => setTimeout(r, 700));
					flying--;
					await route.fulfill({ response: res });
				},
			);
			const accent = card.getByRole("textbox", { name: "accent colour", exact: true });
			await accent.fill("#aa3300");
			await accent.press("Enter");
			await page.waitForTimeout(400);
			// A second edit while the first is in flight, then a third: only the newest goes next.
			await accent.fill("#993300");
			await accent.press("Enter");
			await accent.fill("#883300");
			await accent.press("Enter");
			await expect.poll(() => sent, { timeout: 10_000 }).toEqual(["#aa3300", "#883300"]);
			await expect.poll(() => flying).toBe(0);
			expect(most).toBe(1);
			expect(await themeVar(page, "--theme-accent")).toBe("#883300");
			const id = new URL(page.url()).searchParams.get("s");
			const kept = (await (await request.get(`${ASK}/session/${id}`)).json()) as { view: { theme: { accent: string } } };
			expect(kept.view.theme.accent).toBe("#883300");
		});

		test("the colour picker previews while dragged, and anything but choosing puts the page back", async ({ page }) => {
			await open(page);
			await askTyped(page, "theme sky");
			const card = themeCards(page);
			await expect(card).toHaveAttribute("data-state", "active", { timeout: 15_000 });
			await ready(page);
			const pick = card.getByLabel("pick the paper colour");
			await pick.evaluate((el: HTMLInputElement) => {
				el.value = "#ffeecc";
				el.dispatchEvent(new Event("input", { bubbles: true }));
			});
			expect(await themeVar(page)).toBe("#ffeecc");
			// The native picker closed with no blur and no change: the next press puts it back.
			await page.mouse.click(5, 5);
			expect(await themeVar(page)).toBe(PRESETS.sky.paper);
			await pick.evaluate((el: HTMLInputElement) => {
				el.value = "#ffeecc";
				el.dispatchEvent(new Event("input", { bubbles: true }));
				el.dispatchEvent(new Event("change", { bubbles: true }));
			});
			expect(await themeVar(page)).toBe("#ffeecc");
			await page.mouse.click(5, 5);
			expect(await themeVar(page)).toBe("#ffeecc");
			await expect(card.getByRole("textbox", { name: "paper colour", exact: true })).toHaveValue("#ffeecc");
		});

		test("after two themes the first card is past, with ↺ restore; restoring brings its look back and moves the editing onto it", async ({ page }) => {
			await open(page);
			await askTyped(page, "theme night");
			await ready(page);
			await askTyped(page, "theme sky");
			await ready(page);
			const [first, second] = [themeCards(page).first(), themeCards(page).last()];
			await expect(first).toHaveAttribute("data-state", "past");
			await expect(second).toHaveAttribute("data-state", "active");
			await expect(first.getByRole("textbox")).toHaveCount(0);
			// A past card is drawn in the theme it recorded, not the page's.
			const bg = (l: typeof first) => l.evaluate((el) => getComputedStyle(el).backgroundColor);
			const rgb = (hex: string) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;
			expect(await bg(first)).toBe(rgb(PRESETS.night.paper));
			expect(await bg(second)).toBe(rgb(PRESETS.sky.paper));
			const restore = first.getByRole("button", { name: "↺ restore" });
			await expect(restore).toBeVisible();
			await expect(second.getByRole("button", { name: "↺ restore" })).toHaveCount(0);
			await restore.click();
			expect(await themeVar(page)).toBe(PRESETS.night.paper);
			await expect(first).toHaveAttribute("data-state", "active");
			await expect(second).toHaveAttribute("data-state", "past");
			await expect(first.getByRole("textbox", { name: "paper colour", exact: true })).toHaveValue(PRESETS.night.paper);
			await expect(second.getByRole("button", { name: "↺ restore" })).toBeVisible();
			expect(await bg(second)).toBe(rgb(PRESETS.sky.paper));
			// No new turn: restoring asks nothing.
			await expect(turns(page)).toHaveCount(2);
		});
	});

	test.describe("the prompt's two looks, as Powerlevel10k's", () => {
		const html = (page: Page) => page.locator("html");

		test("p10k switches lean to rainbow (one line) and back; the link opens in it; clear keeps it", async ({ page, browser }) => {
			await open(page);
			await expect(html(page)).toHaveAttribute("data-p10k-style", "lean");
			await askTyped(page, "p10k");
			// Asked as the free question it stands for.
			await expect(turns(page).first().locator(".chat-echo")).toContainText("p10k rainbow");
			// The receipt is the theme card, its prompt row rainbow.
			await expect(log(page).locator('[data-kind="theme@2"] .chat-theme__style')).toHaveText("rainbow", { timeout: 15_000 });
			await expect(html(page)).toHaveAttribute("data-p10k-style", "rainbow");
			// One line: no status line's right side.
			await expect(page.locator("[data-seg-clock]")).toBeHidden();
			await expect(page).toHaveURL(/\?s=[A-Za-z0-9_-]{22}$/);
			const other = await browser.newPage();
			await other.addInitScript((url) => ((window as { __chatAskUrl?: string }).__chatAskUrl = url), ASK);
			await other.goto(page.url());
			await expect(other.locator("html")).toHaveAttribute("data-p10k-style", "rainbow", { timeout: 15_000 });
			await other.close();
			await expect(log(page)).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
			await askTyped(page, "p10k");
			await expect(turns(page).nth(1).locator(".chat-echo")).toContainText("p10k lean");
			await expect(html(page)).toHaveAttribute("data-p10k-style", "lean", { timeout: 15_000 });
			await expect(page.locator("[data-seg-clock]")).toBeVisible();
			await expect(log(page)).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
			await askTyped(page, "rainbow prompt");
			await expect(html(page)).toHaveAttribute("data-p10k-style", "rainbow", { timeout: 15_000 });
			await expect(log(page)).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
			// clear starts a new conversation and keeps the look; a reload too.
			await askTyped(page, "clear");
			await expect(page).toHaveURL(HOME);
			await expect(html(page)).toHaveAttribute("data-p10k-style", "rainbow");
			await page.reload();
			await expect(html(page)).toHaveAttribute("data-p10k-style", "rainbow");
		});
	});

	test("the prompt's status: ✔ and how long the last answer took; a ghost completes a suggestion; Ctrl+L clears", async ({ page }) => {
		await open(page);
		await page.locator("#chat-suggest button", { hasText: "how far have you biked?" }).click();
		await expect(log(page)).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
		await expect(page.locator("[data-seg-ok]")).toHaveText("✔");
		await expect(page.locator("[data-seg-took]")).toHaveText(/^\d+(\.\d)?s$/);
		// The past question keeps only ❯, p10k's transient prompt.
		await expect(turns(page).first().locator(".chat-prompt")).toHaveText("❯");
		// zsh-autosuggestions: the rest of a suggestion, dim; → takes it.
		await input(page).focus();
		await page.keyboard.type("what are");
		await expect(page.locator(".chat-ghost")).toHaveText("what are you listening to?");
		await page.keyboard.press("ArrowRight");
		await expect(input(page)).toHaveValue("what are you listening to?");
		await expect(page.locator(".chat-ghost")).toHaveText("");
		await input(page).fill("");
		// Ctrl+L: the screen and the conversation, as `clear`.
		await page.keyboard.press("Control+l");
		await expect(turns(page)).toHaveCount(0);
	});

	test("first paint: the input with its placeholder, the opening's comment and five suggestions, no emoji", async ({ page }) => {
		await page.goto("/");
		await expect(input(page)).toBeVisible();
		await expect(input(page)).toHaveAttribute("placeholder", "Ask about my rides, music, movies, writing…");
		await expect(page.locator(".chat-intro-line")).toHaveText("# things people ask");
		await expect(suggestBar(page).getByRole("button")).toHaveCount(5);
		await expect(suggestBar(page)).toBeVisible();
		await expect(page.getByRole("navigation", { name: "Ask in emoji" })).toHaveCount(0);
		// The terminal's face is preloaded; the body's Roboto Mono isn't asked for.
		const preloads = await page.locator('link[rel="preload"][as="font"]').evaluateAll((ls) => ls.map((l) => (l as HTMLLinkElement).getAttribute("href")));
		expect(preloads).toContain("/fonts/SpaceMono-400-latin.woff2");
		expect(preloads.some((h) => h?.includes("RobotoMono"))).toBe(false);
		// Words go straight through from the first paint.
		await input(page).fill("how far have you biked?");
		await input(page).press("Enter");
		await expect(turns(page).last().locator(".chat-widget")).toBeVisible({ timeout: 15_000 });
		// The opening's comment goes once the conversation starts.
		await expect(page.locator(".chat-intro-line")).toBeHidden();
	});

	test.describe("before the client is in (it comes after the first paint, src/chat/early.ts)", () => {
		/** Holds the client's chunk (src/chat/page.ts's) until `release()`;
		 *  `asked` collects each question the Worker is asked. */
		async function holdClient(page: Page) {
			let release!: () => void;
			const held = new Promise<void>((r) => (release = r));
			await page.route(/\/_astro\/page\.[\w-]+\.js$/, async (route) => {
				await held;
				await route.continue();
			});
			const asked: string[] = [];
			page.on("request", (r) => {
				if (r.method() === "POST" && r.url() === `${ASK}/ask`) asked.push((r.postDataJSON() as { q: string }).q);
			});
			await page.route(SSE, (route) => route.abort());
			// The preloads hold the load event: wait for the parse only.
			await page.goto("/", { waitUntil: "domcontentloaded" });
			await expect(page.locator("#chat-form")).not.toHaveAttribute("data-ready");
			return { release, asked };
		}

		test("a suggestion tapped shows as pressed, and is asked once, when the client is in", async ({ page }) => {
			const { release, asked } = await holdClient(page);
			const chip = suggestBar(page).getByRole("button", { name: "what do you do?" });
			await chip.click();
			await chip.click();
			await expect(chip).toHaveAttribute("data-pressed", "");
			await expect(input(page)).toBeEditable();
			release();
			await started(page);
			await expect(turns(page)).toHaveCount(1, { timeout: 15_000 });
			await expect(turns(page).first().locator(".chat-echo")).toContainText("what do you do?");
			await expect(log(page)).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
			await expect(suggestBar(page).locator("[data-pressed]")).toHaveCount(0);
			expect(asked).toEqual(["what do you do?"]);
			// On a mouse, the prompt line takes the focus back, as after any click.
			await expect(input(page)).toBeFocused();
		});

		test("typing after a suggestion is tapped lets it go: the typing stays, nothing is asked", async ({ page }) => {
			const { release, asked } = await holdClient(page);
			const chip = suggestBar(page).getByRole("button", { name: "what do you do?" });
			await chip.click();
			await input(page).pressSequentially("hello");
			await expect(chip).not.toHaveAttribute("data-pressed");
			release();
			await started(page);
			await expect(input(page)).toHaveValue("hello");
			await expect(turns(page)).toHaveCount(0);
			expect(asked).toEqual([]);
		});

		test("Enter in the prompt line keeps the question there, typeable, and asks it once, when the client is in", async ({ page }) => {
			const { release, asked } = await holdClient(page);
			await input(page).fill("what do you do?");
			await input(page).press("Enter");
			await input(page).press("Enter");
			await expect(input(page)).toHaveValue("what do you do?");
			await expect(input(page)).toBeEditable();
			expect(page.url()).toMatch(HOME);
			release();
			await started(page);
			await expect(turns(page)).toHaveCount(1, { timeout: 15_000 });
			await expect(turns(page).first().locator(".chat-echo")).toContainText("what do you do?");
			await expect(input(page)).toHaveValue("");
			await expect(log(page)).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
			expect(asked).toEqual(["what do you do?"]);
		});
	});

	test.describe("before the card layer is in (it loads when the browser is idle, src/chat/card-layer.ts)", () => {
		/** Holds the card layer's chunk until `release()`. */
		async function holdCards(page: Page) {
			let release!: () => void;
			const held = new Promise<void>((r) => (release = r));
			await page.route(/\/_astro\/chat-cards\.[\w-]+\.js$/, async (route) => {
				await held;
				await route.continue();
			});
			return release;
		}
		/** A rides card titled `title`, as the Worker sends one. */
		const rides = (id: string, title: string) =>
			upgradeWidget({ type: "widget", id, tool: "c1", kind: "stat", v: 1, status: "ready", data: { ...STAT, title }, text: `${title}: 40 mi` });
		const box = (l: ReturnType<Page["locator"]>) => l.evaluate((e) => ({ top: e.getBoundingClientRect().top + scrollY, height: e.getBoundingClientRect().height }));

		test("a card that comes first holds its place at about its height; the words after it don't wait; the card takes the place", async ({ page }) => {
			const release = await holdCards(page);
			await stubWorker(page, [
				{ type: "start", v: 2, id: "m1" },
				{ type: "tool", id: "c1", name: "rides", args: { verb: "stats" }, state: "done" },
				rides("w1", "bay wheels · lifetime"),
				{ type: "text", id: "t1", delta: "After the card." },
				SUGGEST,
				{ type: "done" },
			]);
			await open(page);
			await askTyped(page, "how far have you biked?");
			const answer = turns(page).last().locator(".chat-answer");
			const held = answer.locator(".chat-slot--held");
			await expect(held).toHaveCount(1);
			await expect(held).toHaveAttribute("aria-busy", "true");
			// The words, the suggestions and the turn's end come without the cards.
			await expect(answer.locator(".chat-text")).toHaveText("After the card.");
			await expect(suggestBar(page).getByRole("button")).toHaveText(["how far have you biked?"]);
			await expect(log(page)).toHaveAttribute("aria-busy", "false");
			const [was, text] = [await box(held), await box(answer.locator(".chat-text"))];
			release();
			const card = widget(page, "bay wheels · lifetime");
			await expect(card).toBeVisible();
			await expect(held).toHaveCount(0);
			// In the block's place, at its height (card-size.ts), so nothing moved.
			const slot = await box(answer.locator(".chat-slot"));
			expect(slot.top).toBe(was.top);
			expect(Math.abs(slot.height - was.height)).toBeLessThanOrEqual(4);
			expect(Math.abs((await box(answer.locator(".chat-text"))).top - text.top)).toBeLessThanOrEqual(4);
			expect(await answer.evaluate((a) => [...a.children].map((c) => c.className))).toEqual(["chat-tool", "chat-slot", "chat-text"]);
		});

		test("a card layer that can't load leaves each card's text, and holds no place for the next", async ({ page }) => {
			await page.route(/\/_astro\/chat-cards\.[\w-]+\.js$/, (route) => route.abort());
			await stubWorker(page, [{ type: "start", v: 2, id: "m1" }, rides("w1", "bay wheels · lifetime"), { type: "done" }]);
			await open(page);
			for (const n of [1, 2]) {
				await askTyped(page, "how far have you biked?");
				await expect(log(page)).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
				const answer = turns(page).nth(n - 1).locator(".chat-answer");
				await expect(answer.locator(".chat-text")).toHaveText("bay wheels · lifetime: 40 mi");
				await expect(answer.locator(".chat-slot")).toHaveCount(0);
			}
		});

		test("a card layer that fails, then loads: it's tried again by itself, and the cards shown as text are drawn in their places", async ({ page }) => {
			let block = true;
			await page.route(/\/_astro\/chat-cards\.[\w-]+\.js$/, (route) => (block ? route.abort() : route.continue()));
			await stubWorker(page, [
				{ type: "start", v: 2, id: "m1" },
				rides("w1", "bay wheels · lifetime"),
				{ type: "text", id: "t1", delta: "After the card." },
				{ type: "done" },
			]);
			await open(page);
			for (const n of [1, 2]) {
				await askTyped(page, "how far have you biked?");
				await expect(log(page)).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
				await expect(turns(page).nth(n - 1).locator(".chat-text")).toHaveText(["bay wheels · lifetime: 40 mi", "After the card."]);
			}
			block = false;
			await page.evaluate(() => window.dispatchEvent(new Event("online")));
			for (const n of [0, 1]) {
				const answer = turns(page).nth(n).locator(".chat-answer");
				await expect(answer.locator(".chat-slot")).toHaveCount(1);
				expect(await answer.evaluate((a) => [...a.children].map((c) => c.className))).toEqual(["chat-slot", "chat-text"]);
			}
		});

		test("a card layer that fails once is in by itself, with nothing asked of the page", async ({ page }) => {
			let hits = 0;
			await page.route(/\/_astro\/chat-cards\.[\w-]+\.js$/, (route) => (++hits === 1 ? route.abort() : route.continue()));
			await stubWorker(page, [{ type: "start", v: 2, id: "m1" }, rides("w1", "bay wheels · lifetime"), { type: "done" }]);
			await open(page);
			await expect.poll(() => hits, { timeout: 10_000 }).toBe(2);
			await askTyped(page, "how far have you biked?");
			await expect(widget(page, "bay wheels · lifetime")).toBeVisible();
		});

		test("a now playing card that comes first is live as soon as it's drawn: the stream opens with it, its reading redraws the part", async ({ page }) => {
			const FEED = "https://feed.test/";
			await page.addInitScript((url) => ((window as { __chatLiveFeed?: string }).__chatLiveFeed = url), FEED);
			let opened = 0;
			await page.route(`${FEED}**`, (route) => {
				opened++;
				return route.fulfill({
					status: 200,
					headers: { "content-type": "text/event-stream", "access-control-allow-origin": "*" },
					body: `retry: 86400000\ndata: ${JSON.stringify({ track: "New Slang", artists: "The Shins", url: "https://open.spotify.com/track/x", progress: 72_000, duration: 231_000, playing: true, time: new Date().toISOString() })}\n\n`,
				});
			});
			const release = await holdCards(page);
			const part = { type: "track", source: "music", track: "Old Song", artists: "Someone", playing: true, progressMs: 10_000, durationMs: 231_000, at: Date.now() };
			await stubWorker(page, [
				{ type: "start", v: 2, id: "m1" },
				{ type: "tool", id: "c1", name: "now_playing", args: {}, state: "done" },
				{ type: "widget", id: "w1", tool: "c1", kind: "card", v: 1, status: "ready", data: { name: "spotify", title: "spotify · now playing", parts: [part] }, text: "spotify · now playing: Old Song" },
				{ type: "done" },
			]);
			await open(page);
			await askTyped(page, "what are you listening to?");
			const answer = turns(page).last().locator(".chat-answer");
			await expect(answer.locator(".chat-slot--held")).toHaveCount(1);
			await expect(log(page)).toHaveAttribute("aria-busy", "false");
			// Nothing live waits on a card that isn't drawn: no stream yet.
			expect(opened).toBe(0);
			release();
			const track = answer.locator('[data-part="track"]');
			// The stream's reading, drawn in the part's place.
			await expect(track.getByRole("link", { name: "New Slang" })).toBeVisible();
			expect(opened).toBe(1);
		});

		test("several cards that come first are drawn in their order, each in its own place", async ({ page }) => {
			const release = await holdCards(page);
			await stubWorker(page, [
				{ type: "start", v: 2, id: "m1" },
				rides("w1", "first card"),
				{ type: "text", id: "t1", delta: "Between." },
				rides("w2", "second card"),
				rides("w3", "third card"),
				{ type: "done" },
			]);
			await open(page);
			await askTyped(page, "how far have you biked?");
			const answer = turns(page).last().locator(".chat-answer");
			await expect(answer.locator(".chat-slot--held")).toHaveCount(3);
			await expect(answer.locator(".chat-text")).toHaveText("Between.");
			release();
			await expect(answer.locator(".chat-slot--held")).toHaveCount(0);
			await expect(answer.getByRole("figure")).toHaveCount(3);
			expect(await answer.evaluate((a) => [...a.children].map((c) => c.querySelector("figcaption")?.textContent?.trim() ?? c.textContent))).toEqual([
				"first card",
				"Between.",
				"second card",
				"third card",
			]);
		});
	});

	test("the opening's suggestions in the page's HTML are the ones the client draws: labels, order and markup", async ({ page, request }) => {
		const html = await (await request.get("/")).text();
		const shell = html.match(/<nav id="chat-suggest"[^>]*>([\s\S]*?)<\/nav>/)![1]!;
		expect(shell).toContain('<button class="chat-suggestion" type="button">');
		// The same page with none in its HTML: the client draws its own.
		await page.route((url) => url.pathname === "/", (route) => route.fulfill({ contentType: "text/html", body: html.replace(shell, "") }));
		await open(page);
		const drawn = await suggestBar(page).innerHTML();
		// Both as the browser parses them, so an entity written either way compares equal.
		expect(drawn).toBe(await page.evaluate((s) => Object.assign(document.createElement("template"), { innerHTML: s }).innerHTML, shell));
		await expect(suggestBar(page).getByRole("button")).toHaveText(["how far have you biked?", "what are you listening to?", "what do you do?", "what movie are you seeing next?", "what have you written lately?"]);
	});

	test("the suggestions are in the ink, italic, at 4.5:1 or more on every paper", async ({ page }) => {
		await open(page);
		const looks = Object.fromEntries(Object.entries(PRESETS).map(([n, t]) => [n, themeVars(t)]));
		const ratios = await page.evaluate((looks) => {
			const rgb = (css: string) => {
				const x = document.createElement("canvas").getContext("2d")!;
				x.fillStyle = css;
				x.fillRect(0, 0, 1, 1);
				return [...x.getImageData(0, 0, 1, 1).data].slice(0, 3);
			};
			const lum = (c: number[]) => c.map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i]!, 0);
			const chip = document.querySelector<HTMLElement>(".chat-suggestion")!;
			const out: Record<string, number> = {};
			for (const [preset, vars] of Object.entries(looks)) {
				for (const [k, v] of Object.entries(vars)) document.documentElement.style.setProperty(k, v);
				const [a, b] = [lum(rgb(getComputedStyle(chip).color)), lum(rgb(getComputedStyle(document.body).backgroundColor))].sort((m, n) => n - m);
				out[preset] = (a! + 0.05) / (b! + 0.05);
			}
			return out;
		}, looks);
		for (const [at, r] of Object.entries(ratios)) expect(r, at).toBeGreaterThanOrEqual(4.5);
		await expect(page.locator(".chat-suggestion").first()).toHaveCSS("font-style", "italic");
	});

	test("the suggestions move on: after the bike chip, mostly bike questions, never the one clicked", async ({ page }) => {
		await open(page);
		await page.locator("#chat-suggest button", { hasText: "how far have you biked?" }).click();
		await expect(widget(page)).toBeVisible({ timeout: 15_000 });
		await expect(log(page)).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
		const chips = suggestBar(page).getByRole("button");
		await expect(chips).toHaveText(["how much did you ride this week?", "how much did you ride last month?", "what was your best day ever?", "what are you listening to?", "what do you do?"]);
		// Another bike question: still bike first, and neither asked one comes back.
		await chips.filter({ hasText: "how much did you ride last month?" }).click();
		await expect(turns(page)).toHaveCount(2);
		await expect(log(page)).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
		const now = await chips.allTextContents();
		expect(now).not.toContain("how far have you biked?");
		expect(now).not.toContain("how much did you ride last month?");
		expect(now.filter((l) => /ride|biked|best day/.test(l)).length).toBeGreaterThanOrEqual(2);
	});

	test("the agent card: the /chat agent for A2A, every tool a skill", async ({ request }) => {
		const res = await request.get("/.well-known/agent-card.json");
		expect(res.ok()).toBe(true);
		const card = (await res.json()) as { name: string; url: string; protocolVersion: string; skills: { id: string; tags: string[] }[] };
		expect(card.protocolVersion).toBe("0.3.0");
		expect(card.url).toMatch(/\/a2a$/);
		expect(card.skills.map((s) => s.id)).toEqual(expect.arrayContaining(["rides", "now_playing", "writing", "set_theme"]));
		expect(card.skills.find((s) => s.id === "set_theme")!.tags).toContain("write");
	});
});
