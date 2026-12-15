import { readFileSync } from "node:fs";
import { CARDS } from "@whois/chat-protocol/cards";
import { FIXTURES } from "@whois/chat-protocol/cards/fixtures";
import { encodeEvent, type AskEvent } from "@whois/chat-protocol/events";
import { test, expect, type Page } from "./fixtures/test";

/**
 * THE /chat TRANSCRIPT (src/pages/chat.astro, src/chat/). The opening is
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

/** The newest written post in the index. */
const latestPost = () => {
	const index = JSON.parse(readFileSync("src/data/posts.json", "utf8")) as { kind: string; slug: string; number: string; title: string; date: string; url: string }[];
	return index.filter((e) => e.kind === "txt").sort((a, b) => (a.date < b.date ? 1 : -1))[0]!;
};
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The opening's suggestions bar: there once the page has started. */
const suggestBar = (page: Page) => page.getByRole("navigation", { name: "Suggested questions" });

/** Opens /chat and waits for it to start: the suggestions drawn, the log
 *  not busy. */
async function open(page: Page) {
	await page.route(SSE, (route) => route.abort());
	await page.goto("/chat/");
	await expect(suggestBar(page).getByRole("button").first()).toBeVisible({ timeout: 15_000 });
	await expect(log(page)).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
}

/** Events as the Worker's NDJSON body, each checked as the Worker checks
 *  it (checkEvent throws on one the protocol doesn't allow). */
const ndjson = (events: object[]) => events.map((e) => encodeEvent(e as AskEvent)).join("");

const SUGGEST = { type: "suggest", id: "s1", items: [{ id: "rides.lifetime", label: "how far have you biked?", action: { type: "ask", prompt: "how far have you biked?" } }] };

const STAT = { name: "bike", title: "bay wheels · lifetime", value: 40, display: "40", unit: "mi", items: [{ label: "rides", value: "12" }] };

/** An answer that streams: a repeated text id, a tool going running → done,
 *  a widget, and a sticker on it. */
const STREAM = [
	{ type: "start", v: 2, id: "m1" },
	{ type: "tool", id: "c1", name: "rides", args: { view: "by_day" }, state: "running" },
	{ type: "text", id: "t1", delta: "I rode " },
	{ type: "text", id: "t1", delta: "40 miles " },
	{ type: "text", id: "t1", delta: "this year." },
	{ type: "tool", id: "c1", name: "rides", args: { view: "by_day" }, state: "done" },
	{ type: "widget", id: "w1", tool: "c1", kind: "stat", v: 1, status: "ready", data: STAT, text: "bay wheels · lifetime: 40 mi" },
	{ type: "doodle", id: "d1", target: "w1", sticker: "wheel" },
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
	{ type: "tool", id: "c1", name: "rides", args: { view: "by_day" }, state: "running" },
	{ type: "tool", id: "c1", name: "rides", args: { view: "by_day" }, state: "done" },
	{ type: "text", id: "t1", delta: "A week of rides." },
	{ type: "widget", id: "w1", tool: "c1", kind: "list", v: 1, status: "ready", data: LIST, text: "bay wheels · last 7 days: 23 mi" },
	{ type: "done" },
];

/** A film seen, as the movies tool draws it: its poster on TMDB's image CDN
 *  (answered by tests/fixtures/test.ts with a stub poster, never TMDB). */
const FILM = FIXTURES["film@1"].full;
/** Kinds drawn as skeleton cards (src/chat/cards/skeleton.ts): each as
 *  one widget event of its full fixture, and a field of its data the dump
 *  shows. */
const SKELETONS = [
	{ key: "tally@1", field: "display", value: "3" },
	{ key: "film@1", field: "date", value: "2026-11-21" },
].map(({ key, ...rest }) => {
	const [kind, v] = key.split("@");
	const data = FIXTURES[key as "tally@1" | "film@1"].full;
	return { kind: kind!, v: Number(v), data, text: CARDS.get(key)!.text(data as never), ...rest };
});

test.describe("/chat", () => {
	test.beforeEach(async ({ page }) => {
		await page.addInitScript((url) => ((window as { __chatAskUrl?: string }).__chatAskUrl = url), ASK);
		// Typing open: the first steps (emoji only) have their own tests.
		await page.addInitScript(() => localStorage.setItem("chat-voice", "3"));
	});

	test("opens with the intro, the prompt line and the suggestions, and an empty log", async ({ page }) => {
		await open(page);
		await expect(page.getByRole("heading", { level: 1 })).toHaveText("Tristan & other stories");
		await expect(page.locator(".chat-about")).toHaveText("American computer programmer and human-computer interaction engineer.");
		// The login banner: tight rows, its links, and a last login a day and a bit ago.
		const motd = page.locator(".chat-motd");
		await expect(motd.getByRole("link")).toHaveText(["/writing", "/projects", "github.com/tatimblin"]);
		await expect(motd.getByRole("link", { name: "/writing" })).toHaveAttribute("href", "/txt/");
		await expect(motd.getByRole("link", { name: "/projects" })).toHaveAttribute("href", "https://github.com/tatimblin?tab=repositories");
		await expect(motd).toContainText(/Last login: \w{3}, \w{3} \d{1,2}, \d{2}:\d{2} from 192\.168\.1\.1/);
		expect((await motd.textContent())!.split("\n").filter((l) => !l.trim())).toEqual([]);
		// The art is placeholder art, and a click on it focuses the prompt line.
		await expect(page.locator(".chat-art img")).toHaveAttribute("src", "/art/placeholder-temporary.png");
		await page.locator(".chat-art").click();
		await expect(input(page)).toBeFocused();
		// No home link, no "skeleton" header; the log starts empty.
		await expect(page.locator(".chat-page a[href='/']")).toHaveCount(0);
		await expect(page.getByRole("log", { name: "Conversation" })).toBeAttached();
		await expect(turns(page)).toHaveCount(0);
		const suggestions = suggestBar(page).getByRole("button");
		await expect(suggestions).toHaveText(["how far have you biked?", "what are you listening to?", "what do you do?", "how many days did you train this week?", "what movie are you seeing next?", "what have you written lately?", "how much did you ride last month?", "help"]);
		await expect(input(page)).toBeVisible();
		// The live prompt, two lines as Powerlevel10k's lean prompt: who and
		// where, the time; then ❯ and the line.
		await expect(page.locator(".chat-form .chat-prompt")).toHaveText("❯");
		await expect(page.locator(".chat-status-line")).toContainText(/^guest@tristan\s*~\/chat.*\d{2}:\d{2}$/);
		// The live prompt is the scrollback's last line: under the log.
		const [logBox, formBox] = [await log(page).boundingBox(), await page.locator("#chat-form").boundingBox()];
		expect(formBox!.y).toBeGreaterThanOrEqual(logBox!.y + logBox!.height);
	});

	test("the profile suggestion draws a list of facts with its links", async ({ page }) => {
		await open(page);
		await page.locator("#chat-suggest button", { hasText: "what do you do?" }).click();
		const card = widget(page, "tristan · work");
		await expect(card).toBeVisible({ timeout: 15_000 });
		await expect(card.getByRole("link", { name: /posts/ })).toHaveAttribute("href", "https://tristantimblin.dev/txt/");
		await expect(turns(page).nth(0).locator(".chat-text").last()).toContainText("I'm a software engineer");
		// A clicked suggestion keeps the bar as it was.
		await expect(page.locator("#chat-suggest button").first()).toHaveText("how far have you biked?");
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
			const url = new URL(href);
			expect(url.origin).toBe("https://tristantimblin.dev");
			expect(index.some((e) => e.url === url.pathname)).toBe(true);
			// The same path on this build is a real page.
			expect((await request.get(url.pathname)).status()).toBe(200);
		}
		await expect(turns(page).nth(0).locator(".chat-text").last()).toContainText("My latest posts and demos are");
	});

	test("the latest post, read: a quote card of its opening, its footer a real link to the post's sheet", async ({ page }) => {
		await open(page);
		// A template question (offered as a follow-up to the latest post):
		// answered for free, no Worker.
		await askTyped(page, "what's your latest post about?");
		const latest = latestPost();
		const card = widget(page, new RegExp(`^${latest.number} · `));
		await expect(card).toBeVisible({ timeout: 15_000 });
		await expect(card.locator("blockquote")).toHaveCount(1);
		// The post's sheet over the chat, at its opening line.
		await expect(card.locator("blockquote footer a")).toHaveAttribute("href", new RegExp(`^/chat/${latest.slug}/\\?q=.+`));
		await expect(card.locator("blockquote footer a")).toHaveText(new RegExp(`^${escapeRe(latest.title)} · `));
		await expect(card.locator("blockquote footer a")).not.toHaveAttribute("target", /.+/);
		await expect(turns(page).nth(0).locator(".chat-text").last()).toContainText(`"${latest.title}" opens: "`);
	});

	test("every passage the chat can quote links to a section the built post has", async ({ request }) => {
		const index = JSON.parse(readFileSync("src/data/posts.json", "utf8")) as { url: string; slug: string; passages: { anchor?: string }[] }[];
		let checked = 0;
		for (const e of index) {
			const anchors = [...new Set(e.passages.flatMap((p) => (p.anchor ? [p.anchor] : [])))];
			if (!anchors.length) continue;
			// The post's own page, and its sheet over the chat (/chat/<slug>/).
			for (const url of e.url.startsWith("/txt/") ? [e.url, `/chat/${e.slug}/`] : [e.url]) {
				const html = await (await request.get(url)).text();
				for (const a of anchors) {
					expect([url, a, html.includes(` id="${a}"`)]).toEqual([url, a, true]);
					checked++;
				}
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

	test("a suggestion draws the rides widget with an unclipped sticker", async ({ page }) => {
		await open(page);
		await page.locator("#chat-suggest button", { hasText: "how far have you biked?" }).click();
		await expect(turns(page).nth(0).locator(".chat-question")).toHaveText("how far have you biked?");
		const box = widget(page, "bay wheels · lifetime");
		await expect(box).toBeVisible({ timeout: 15_000 });
		await expect(box.locator(".ds-figure")).toHaveText(/^[\d,.]+ mi$/);
		await expect(box.getByRole("listitem")).toHaveText([/ rides$/, / mph average$/]);
		await expect(log(page).locator(".chat-tool").first()).toHaveText(/^▸ rides\(/);
		const sticker = box.locator(".chat-sticker");
		await expect(sticker).toBeVisible();
		await expect(sticker).toHaveAttribute("aria-hidden", "true");
		// Nothing between the sticker and the scrolling column clips it, and it
		// lies inside the column's box, so the column can't either.
		const clipped = await sticker.evaluate((img) => {
			const scroller = document.getElementById("chat-scroll")!;
			for (let n = img.parentElement; n && n !== scroller; n = n.parentElement) {
				const s = getComputedStyle(n);
				if (s.overflowX !== "visible" || s.overflowY !== "visible") return `clipped by ${n.className}`;
			}
			const r = img.getBoundingClientRect();
			const c = scroller.getBoundingClientRect();
			return r.left >= c.left && r.right <= c.right ? "" : `outside the column: ${r.left}–${r.right} in ${c.left}–${c.right}`;
		});
		expect(clipped).toBe("");
	});

	test("keyboard only: Tab to the prompt line, type, Enter", async ({ page }) => {
		await open(page);
		// From the top of the page, as a keyboard user arrives.
		await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
		for (let i = 0; i < 24 && !(await input(page).evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
		await expect(input(page)).toBeFocused();
		await page.keyboard.type("who are you");
		await page.keyboard.press("Enter");
		await expect(turns(page).nth(0).locator(".chat-question")).toHaveText("who are you");
		await expect(turns(page).nth(0).locator(".chat-answer")).toContainText("it isn't switched on yet", { timeout: 15_000 });
		await expect(log(page)).toHaveAttribute("aria-busy", "false");
		await expect(input(page)).toBeFocused();
		await expect(input(page)).toHaveValue("");
		// ↑ brings the question back.
		await page.keyboard.press("ArrowUp");
		await expect(input(page)).toHaveValue("who are you");
	});

	test("a heading phrase asks its question", async ({ page }) => {
		await open(page);
		await page.locator("#chat-suggest button", { hasText: "help" }).click();
		await expect(log(page)).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
		await log(page).locator(".th").getByRole("button", { name: "his bike rides" }).click();
		await expect(turns(page).nth(1).locator(".chat-question")).toHaveText("how far have you biked?");
		await expect(widget(page)).toBeVisible({ timeout: 15_000 });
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
		await expect(answer.locator('[data-id="c1"]')).toHaveText("▸ rides(view: by_day)");
		await expect(answer.locator('[data-id="c1"]')).toHaveAttribute("data-state", "done");
		// One widget, wearing its sticker, after the text it came after.
		const widget = answer.locator('[data-id="w1"]');
		await expect(widget).toHaveCount(1);
		await expect(widget.getByRole("figure", { name: "bay wheels · lifetime" })).toBeVisible();
		await expect(widget.locator(".ds-figure")).toHaveText("40 mi");
		await expect(widget.getByRole("listitem")).toHaveText(["12 rides"]);
		await expect(widget.locator(".chat-sticker")).toHaveCount(1);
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
		// Every frame, how far anything pokes past the column sideways, and
		// how many frames the sticker's slap was sampled in.
		await page.evaluate(() => {
			const w = window as { __wide?: number; __slapFrames?: number };
			w.__wide = 0;
			w.__slapFrames = 0;
			const scroller = document.getElementById("chat-scroll")!;
			const tick = () => {
				w.__wide = Math.max(w.__wide!, scroller.scrollWidth - scroller.clientWidth, document.documentElement.scrollWidth - document.documentElement.clientWidth);
				const s = document.querySelector(".chat-sticker");
				if (s?.getAnimations().some((a) => a.playState === "running")) w.__slapFrames!++;
				requestAnimationFrame(tick);
			};
			requestAnimationFrame(tick);
		});
		await page.locator("#chat-suggest button", { hasText: "how far have you biked?" }).click();
		await expect(widget(page).locator(".chat-sticker")).toBeVisible({ timeout: 15_000 });
		await expect(log(page)).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
		// The sticker lands inside the column, and no frame of its slap ran
		// past it.
		const sticker = log(page).locator(".chat-sticker");
		await expect.poll(() => sticker.evaluate((n) => n.getAnimations().every((a) => a.playState === "finished"))).toBe(true);
		const slap = await page.evaluate(() => {
			const w = window as { __wide?: number; __slapFrames?: number };
			return { frames: w.__slapFrames!, wide: w.__wide! };
		});
		expect(slap.frames).toBeGreaterThan(3);
		expect(slap.wide).toBe(0);
		const inside = await sticker.evaluate((img) => {
			const r = img.getBoundingClientRect();
			const c = document.getElementById("chat-scroll")!.getBoundingClientRect();
			return r.left >= c.left && r.right <= c.right;
		});
		expect(inside).toBe(true);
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

	test("a running answer shows its dots and hides the next prompt; text typed meanwhile runs next", async ({ page }) => {
		await slowMusic(page);
		await open(page);
		await page.locator("#chat-suggest button", { hasText: "what are you listening to?" }).click();
		const tool = turns(page).nth(0).locator('.chat-tool[data-state="running"]');
		await expect(tool).toBeVisible({ timeout: 5_000 });
		expect(await tool.evaluate((n) => getComputedStyle(n, "::after").content)).toMatch(/^"(\.\.\.|…)"/);
		await expect(log(page)).toHaveAttribute("aria-busy", "true");
		await expect(page.locator(".chat-form .chat-prompt")).toBeHidden();
		// The prompt line still takes typing, and Enter queues the question:
		// off the line, onto the "next" line over it.
		await input(page).focus();
		await page.keyboard.type("who are you");
		await page.keyboard.press("Enter");
		await expect(input(page)).toHaveValue("");
		await expect(page.locator(".chat-form")).toHaveClass(/is-queued/);
		await expect(page.locator(".chat-queued")).toBeVisible();
		await expect(page.locator(".chat-queued-q")).toHaveText("who are you");
		await expect(input(page)).toHaveAccessibleDescription("Asked next: who are you");
		await expect(turns(page)).toHaveCount(1);
		// When the answer ends, the queued question is asked.
		await expect(turns(page).nth(1).locator(".chat-question")).toHaveText("who are you", { timeout: 15_000 });
		await expect(turns(page).nth(1).locator(".chat-answer")).toContainText("it isn't switched on yet", { timeout: 15_000 });
		await expect(log(page)).toHaveAttribute("aria-busy", "false");
		await expect(page.locator(".chat-form .chat-prompt")).toBeVisible();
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

	test("after a mouse click on a suggestion the prompt line takes the focus back; after Enter on one, it stays", async ({ page }) => {
		await open(page);
		await page.locator("#chat-suggest button", { hasText: "how far have you biked?" }).click();
		await expect(widget(page)).toBeVisible({ timeout: 15_000 });
		await expect(log(page)).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
		await expect(input(page)).toBeFocused();
		const help = page.locator("#chat-suggest button", { hasText: "help" });
		await help.focus();
		await page.keyboard.press("Enter");
		await expect(turns(page)).toHaveCount(2);
		await expect(log(page)).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
		await expect(page.locator("#chat-suggest button", { hasText: "help" })).toBeFocused();
	});

	test("the page's controls wear the DS focus ring; prose keeps a reading measure", async ({ page }) => {
		await open(page);
		const help = page.locator("#chat-suggest button", { hasText: "help" });
		await page.keyboard.press("Tab");
		await help.focus();
		const ring = await help.evaluate((b) => ({ style: getComputedStyle(b).outlineStyle, width: getComputedStyle(b).outlineWidth }));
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
		for (const q of ["how far have you biked?", "how much did you ride last month?"]) {
			await page.locator("#chat-suggest button", { hasText: q }).click();
			await expect(log(page)).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
		}
		await page.setViewportSize({ width, height });
		await expect
			.poll(() =>
				page.evaluate(() => {
					const s = document.getElementById("chat-scroll")!;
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

	for (const sk of SKELETONS)
		test(`a ${sk.kind}@${sk.v} widget draws as a skeleton card: its kind, its data, its text`, async ({ page }) => {
			await page.setViewportSize({ width: 390, height: 844 });
			await stubWorker(page, [
				{ type: "start", v: 2, id: "m1" },
				{ type: "tool", id: "c1", name: "activity", args: {}, state: "done" },
				{ type: "widget", id: "w1", tool: "c1", kind: sk.kind, v: sk.v, status: "ready", data: sk.data, text: sk.text },
				{ type: "done" },
			]);
			await open(page);
			await askTyped(page, "a question for the skeleton");
			const card = widget(page, String(sk.data.title));
			await expect(card).toBeVisible({ timeout: 15_000 });
			await expect(card).toHaveAttribute("data-kind", `${sk.kind}@${sk.v}`);
			await expect(card.getByText(`${sk.kind}@${sk.v}`, { exact: true })).toBeVisible();
			const term = card.locator(".chat-skeleton-data > dt", { hasText: new RegExp(`^${sk.field}$`) }).first();
			await expect(term).toBeVisible();
			await expect(term.locator("xpath=following-sibling::dd[1]")).toHaveText(sk.value);
			await expect(card).toHaveAccessibleDescription(sk.text);
			// Inside the column: no sideways scroll at a phone's width.
			expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
		});

	test("a film@1 skeleton draws its poster first: an image named for the film, lazy, 2:3, its size set before it loads", async ({ page }) => {
		await page.setViewportSize({ width: 390, height: 844 });
		// w3 is raw: a poster that isn't https is no event a Worker may send
		// (checkEvent refuses it), and the page must still draw no image from it.
		const plainHttp = { type: "widget", id: "w3", tool: "c1", kind: "film", v: 1, status: "ready", data: { ...FILM, film: "Plain HTTP", poster: "http://image.tmdb.org/t/p/w185/x.jpg" }, text: "Plain HTTP: seen" };
		await stubWorker(
			page,
			ndjson([
				{ type: "start", v: 2, id: "m1" },
				{ type: "tool", id: "c1", name: "movies", args: { when: "recent" }, state: "done" },
				{ type: "widget", id: "w1", tool: "c1", kind: "film", v: 1, status: "ready", data: FILM, text: CARDS.get("film@1")!.text(FILM) },
				{ type: "widget", id: "w2", tool: "c1", kind: "film", v: 1, status: "ready", data: { ...FILM, film: "No Poster", poster: undefined }, text: "No Poster: seen Saturday, November 21, 2026 (Drama)" },
			]) +
				`${JSON.stringify(plainHttp)}\n` +
				ndjson([{ type: "done" }]),
		);
		await open(page);
		await askTyped(page, "what have you seen recently?");
		// Each card's header is "AMC · seen": find them by widget id.
		const slot = (id: string) => log(page).locator(`[data-id="${id}"]`).getByRole("figure");
		const card = slot("w1");
		await expect(card).toBeVisible({ timeout: 15_000 });
		await expect(card).toHaveAccessibleName(FILM.title);
		const img = card.getByRole("img", { name: "You Can See Everything" });
		await expect(img).toHaveAttribute("src", FILM.poster);
		await expect(img).toHaveAttribute("loading", "lazy");
		await expect(img).toHaveAttribute("width", "128");
		await expect(img).toHaveAttribute("height", "192");
		// The stub poster loaded (no network), and the box is 2:3 whatever its pixels.
		await expect.poll(() => img.evaluate((n: HTMLImageElement) => n.complete && n.naturalWidth > 0)).toBe(true);
		const box = (await img.boundingBox())!;
		expect(Math.abs(box.height / box.width - 1.5)).toBeLessThan(0.02);
		// At the top of the box: above the kind label and the data.
		const label = (await card.getByText("film@1", { exact: true }).boundingBox())!;
		expect(box.y + box.height).toBeLessThanOrEqual(label.y);
		// No https poster, no image: the data alone.
		await expect(slot("w2")).toBeVisible();
		await expect(slot("w2").getByRole("img")).toHaveCount(0);
		// A poster that isn't https fails the kind's schema: the widget's text instead.
		await expect(slot("w3")).toHaveCount(0);
		await expect(log(page).getByText("Plain HTTP: seen")).toBeVisible();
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
			await expect(rows).toHaveText(["Dec 6 ·", "Dec 7–8 5.3 mi 2 days", "Dec 10 14.7 mi the long way round", "Dec 12 4.2 mi"]);
			const rights = await rows.locator(".ds-readout__value").evaluateAll((ns) => ns.map((n) => Math.round(n.getBoundingClientRect().right)));
			expect(rights).toHaveLength(4);
			expect(new Set(rights).size).toBe(1);
			// The details start in one column too, the range's "2 days" with them.
			const details = await rows.locator(".ds-readout__detail").evaluateAll((ns) => ns.map((n) => Math.round(n.getBoundingClientRect().left)));
			expect(details).toHaveLength(2);
			expect(new Set(details).size).toBe(1);
			const lefts = await rows.locator(".ds-readout__label").evaluateAll((ns) => ns.map((n) => Math.round(n.getBoundingClientRect().left)));
			expect(new Set(lefts).size).toBe(1);
			expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
		});
	}

	test("names: suggestions, figures, speakers and new-tab links", async ({ page }) => {
		const linked = { ...STAT, href: "https://example.com/rides" };
		await stubWorker(page, [
			{ type: "start", v: 2, id: "m1" },
			{ type: "text", id: "t1", delta: "Here." },
			{
				type: "widget",
				id: "w1",
				kind: "stat",
				v: 1,
				status: "ready",
				data: linked,
				text: "bay wheels · lifetime: 40 mi",
			},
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
		expect(await page.getByRole("navigation", { name: "Suggested questions" }).ariaSnapshot()).not.toContain("›");
	});

	test.describe("on a touch screen", () => {
		test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

		test("the echoed questions and the input are 16px (no zoom on focus); the status line is the small one", async ({ page }) => {
			await open(page);
			await page.locator("#chat-suggest button", { hasText: "help" }).tap();
			await expect(log(page).locator(".chat-echo")).toBeVisible({ timeout: 15_000 });
			const sizes = await page.evaluate(() =>
				[".chat-echo", ".chat-echo .chat-prompt", ".chat-form .chat-prompt", ".chat-input", ".chat-status-line"].map((sel) => getComputedStyle(document.querySelector(sel)!).fontSize),
			);
			expect(sizes).toEqual(["16px", "16px", "16px", "16px", "11px"]);
		});

		test("a visitor at the bottom stays there when the window shrinks", async ({ page }) => {
			await shrinks(page, 390, 460);
		});

		test("typing (the keyboard up), the tray's peek steps aside and gives its room back; a tap opens it", async ({ page }) => {
			await open(page);
			const peek = page.getByRole("link", { name: /^Open the writing/ });
			await expect(peek).toBeVisible();
			const padded = () => page.locator(".chat-page").evaluate((el) => getComputedStyle(el).paddingBottom);
			expect(await padded()).not.toBe("0px");
			await input(page).focus();
			await expect(peek).toBeHidden();
			expect(await padded()).toBe("0px");
			await input(page).blur();
			await expect(peek).toBeVisible();
			await peek.tap();
			await expect(page).toHaveURL(/\/chat\/writing\/$/);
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
			await page.locator("#chat-suggest button", { hasText: "how much did you ride last month?" }).tap();
			await expect(turns(page)).toHaveCount(2);
			await expect(log(page)).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
			const focused = await page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName);
			expect(["chat-suggest", "BUTTON"]).toContain(focused);
			await expect(input(page)).not.toBeFocused();
		});
	});

	test("a conversation: each POST carries the last state, a click joins it, clear and a refusal drop it", async ({ page }) => {
		/** A signed state as the Worker sends it (the page never checks the
		 *  signature, only the shape). */
		const state = (n: number) => ({
			v: 3,
			issuedAt: 1_765_000_000_000 + n,
			cid: "abcdefghijklmnop",
			turns: n,
			transcript: [{ q: `question ${n}`, rounds: [], a: `answer ${n}` }],
			sig: String(n).padEnd(43, "A"),
		});
		const bodies: { method: string; q?: string; state?: { issuedAt: number } }[] = [];
		/** What the next answer ends with: a state, or (a refusal) a note and none. */
		let next: "state" | "refuse" = "state";
		let n = 0;
		await page.route((url) => url.origin === ASK && url.pathname === "/ask", (route) => {
			const req = route.request();
			const body = req.postDataJSON() as { q?: string; state?: { issuedAt: number } } | null;
			bodies.push({ method: req.method(), ...body });
			n++;
			const events: object[] = [{ type: "start", v: 2, id: "m1" }];
			if (next === "refuse") events.push({ type: "note", id: "n1", text: "(starting a new conversation)" });
			events.push({ type: "text", id: "t1", delta: `Answer ${n}.` });
			if (next === "state") events.push({ type: "state", id: "x1", state: state(n) });
			events.push({ type: "done" });
			return route.fulfill({ contentType: "application/x-ndjson", body: ndjson(events) });
		});
		await open(page);
		const answered = async (count: number) => {
			await expect(log(page).locator(".chat-text", { hasText: `Answer ${count}.` })).toBeVisible();
			await expect(log(page)).toHaveAttribute("aria-busy", "false");
		};

		// The first question: by POST, no state yet; the answer's state isn't drawn.
		await askTyped(page, "how far all told?");
		await answered(1);
		expect(bodies[0]).toEqual({ method: "POST", q: "how far all told?" });
		await expect(log(page)).not.toContainText("question 1");
		expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem("chat-state") ?? "null")?.issuedAt)).toBe(state(1).issuedAt);

		// The next carries it; a clicked suggestion joins the conversation too.
		await askTyped(page, "and this week?");
		await answered(2);
		expect(bodies[1]).toMatchObject({ method: "POST", q: "and this week?", state: state(1) });
		await page.getByRole("navigation", { name: "Suggested questions" }).getByRole("button", { name: "how far have you biked?" }).click();
		await answered(3);
		expect(bodies[2]).toMatchObject({ q: "how far have you biked?", state: state(2) });

		// A reload keeps the conversation (the same tab).
		await page.reload();
		await expect(log(page)).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
		await askTyped(page, "and the week before?");
		await answered(4);
		expect(bodies[3]!.state).toEqual(state(3));

		// clear: the screen and the conversation; nothing is asked.
		await askTyped(page, "clear");
		await expect(turns(page)).toHaveCount(0);
		await expect(page.locator("#chat-status")).toHaveText(/Cleared/);
		expect(bodies).toHaveLength(4);
		expect(await page.evaluate(() => sessionStorage.getItem("chat-state"))).toBeNull();
		await askTyped(page, "hello again");
		await answered(5);
		expect(bodies[4]).toEqual({ method: "POST", q: "hello again" });

		// A Worker that refuses the state: a note, no new state, and the page drops it.
		next = "refuse";
		await askTyped(page, "and then?");
		await answered(6);
		expect(bodies[5]!.state).toEqual(state(5));
		await expect(log(page).locator(".chat-note", { hasText: "starting a new conversation" })).toBeVisible();
		await askTyped(page, "still there?");
		await answered(7);
		expect(bodies[6]).toEqual({ method: "POST", q: "still there?" });
	});

	test("a new tab starts a new conversation", async ({ page, context }) => {
		await page.route(SSE, (route) => route.abort());
		await page.goto("/chat/");
		await page.evaluate(() => sessionStorage.setItem("chat-state", JSON.stringify({ v: 1 })));
		const other = await context.newPage();
		await other.route(SSE, (route) => route.abort());
		await other.goto("/chat/");
		expect(await other.evaluate(() => sessionStorage.getItem("chat-state"))).toBeNull();
	});

	test("publishes the posts index the /ask Worker reads, as in src/data", async ({ request }) => {
		const posts = await request.get("/chat-data/posts.json");
		expect(posts.status()).toBe(200);
		expect(posts.headers()["content-type"]).toContain("application/json");
		expect(await posts.text()).toBe(readFileSync("src/data/posts.json", "utf8"));
	});

	// READING A POST FROM A QUOTE CARD (src/chat/sheet.ts, page.ts,
	// article.ts, ChatArticleLayout): the card's link is the post's sheet over
	// the chat, /chat/<slug>/?q=<line>#<section>, a client-side swap that
	// slides up over the chat (kept, dimmed, behind it); Back is the chat as
	// left. The sheet is a page of its own: loaded directly it is the sheet.
	test.describe("a quote card's post, as a sheet over the chat", () => {
		/** A Worker answer: a quote@2 card of sub-human's How it's built, then
		 *  words long enough to still be typing when the card is clicked. */
		const LINE = "It runs as a Claude Code hooks module and adds a networking layer between sessions.";
		const QUOTE_CARD = {
			name: "posts",
			title: "txt / 011 · How it's built",
			text: LINE,
			post: "Introducing sub-human: subagents, for humans",
			date: "2026-10-13",
			slug: "subhumans",
			anchor: "how-its-built",
			href: "https://tristantimblin.dev/txt/subhumans/#how-its-built",
		};
		const SHEET = `/chat/subhumans/?q=${encodeURIComponent(LINE)}#how-its-built`;
		const SHEET_URL = new RegExp(`/chat/subhumans/\\?q=${escapeRe(encodeURIComponent(LINE))}#how-its-built$`);
		const answer = (words: string) => [
			{ type: "start", v: 2, id: "m1" },
			{ type: "tool", id: "c1", name: "quote", args: {}, state: "done" },
			{ type: "widget", id: "w1", tool: "c1", kind: "quote", v: 2, status: "ready", data: QUOTE_CARD, text: `“${LINE}” — ${QUOTE_CARD.post}` },
			{ type: "text", id: "t1", delta: words, by: "model" },
			{ type: "state", id: "x1", state: { v: 3, issuedAt: 1, cid: "abcdefghijklmnop", turns: 1, transcript: [], sig: "A".repeat(43) } },
			{ type: "done" },
		];
		const card = (page: Page) => widget(page, "txt / 011 · How it's built");
		const cardLink = (page: Page) => card(page).locator("blockquote footer a");
		/** The words the sheet marked, joined. */
		const marked = (page: Page) => page.evaluate(() => [...document.querySelectorAll("mark[data-chat-quote]")].map((m) => m.textContent).join("").replace(/\s+/g, " "));
		const sheet = (page: Page) => page.locator("[data-sheet]");
		const back = (page: Page) => page.getByRole("link", { name: "Back to the chat" });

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
				state: await page.evaluate(() => sessionStorage.getItem("chat-state")),
			};
			// Scroll the transcript off its bottom, so the scroll is worth restoring.
			await page.locator("#chat-scroll").evaluate((el) => (el.scrollTop = Math.max(0, el.scrollHeight - el.clientHeight - 40)));
			const scrollTop = await page.locator("#chat-scroll").evaluate((el) => el.scrollTop);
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
			// The tray's own box moves, from the peek up to the inset.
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
			await expect(page).toHaveURL(/\/chat\/$/);
			await expect(page.locator("html")).toHaveAttribute("data-sheet-motion", "down");
			await expect(sheet(page)).toHaveCount(0);
			await expect(card(page)).toBeVisible();
			expect(await page.evaluate(() => (window as unknown as { __kept?: boolean }).__kept)).toBe(true);
			expect(await log(page).innerHTML()).toBe(before.log);
			expect(await page.locator("#chat-suggest").innerHTML()).toBe(before.suggest);
			expect(await page.evaluate(() => sessionStorage.getItem("chat-state"))).toBe(before.state);
			expect(await page.locator("#chat-scroll").evaluate((el) => el.scrollTop)).toBe(scrollTop);
			// Focus is back on the link that was followed; the chat still answers.
			await expect(cardLink(page)).toBeFocused();
			await expect(turns(page)).toHaveCount(1);
		});

		test("the sheet's ×, and Esc, go back to the chat; Forward comes back as the sheet", async ({ page }) => {
			await askForCard(page);
			await cardLink(page).click();
			await expect(sheet(page)).toBeVisible();
			await back(page).click();
			await expect(page).toHaveURL(/\/chat\/$/);
			await expect(card(page)).toBeVisible();

			await page.goForward();
			await expect(page).toHaveURL(SHEET_URL);
			await expect(page.locator("html")).toHaveAttribute("data-sheet-found", "found");
			expect(await marked(page)).toBe(LINE);
			await page.keyboard.press("Escape");
			await expect(page).toHaveURL(/\/chat\/$/);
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

		test("loaded directly (or reloaded) the sheet is a page of its own: the line marked, the post's canonical, counted as the post; × goes to /chat", async ({ page }) => {
			await page.route(SSE, (route) => route.abort());
			await page.goto(SHEET);
			await expect(sheet(page)).toBeVisible();
			await expect(page.locator("html")).toHaveAttribute("data-sheet-found", "found");
			expect(await marked(page)).toBe(LINE);
			await expect(page.locator("mark[data-chat-quote]").first()).toBeInViewport();
			await expect(page.getByRole("heading", { level: 1 })).toContainText("sub-human");
			await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", "https://tristantimblin.dev/txt/subhumans/");
			await expect(page.locator('meta[name="hit-path"]')).toHaveAttribute("content", "/txt/subhumans/");
			await page.reload();
			expect(await marked(page)).toBe(LINE);
			await back(page).click();
			await expect(page).toHaveURL(/\/chat\/$/);
			await expect(suggestBar(page).getByRole("button").first()).toBeVisible({ timeout: 15_000 });
		});

		test("a line cut in the middle is still marked, piece by piece; one not there still lands at its section", async ({ page }) => {
			await page.goto(`/chat/subhumans/?q=${encodeURIComponent("It runs as a Claude Code hooks module … between sessions.")}#how-its-built`);
			await expect(page.locator("html")).toHaveAttribute("data-sheet-found", "found");
			expect(await marked(page)).toBe("It runs as a Claude Code hooks modulebetween sessions.");
			await page.goto(`/chat/subhumans/?q=${encodeURIComponent("words this post never says anywhere")}#how-its-built`);
			await expect(page.locator("html")).toHaveAttribute("data-sheet-found", "section");
			await expect(page.locator("mark[data-chat-quote]")).toHaveCount(0);
		});

		test("/txt/<slug>/ is the plain post: no sheet, no bar", async ({ page }) => {
			await page.goto("/txt/subhumans/#how-its-built");
			await expect(sheet(page)).toHaveCount(0);
			await expect(page.locator("[data-sheet-bar]")).toHaveCount(0);
			await expect(page.getByRole("heading", { level: 1 })).toContainText("sub-human");
			expect(await page.locator(".post-page").evaluate((el) => getComputedStyle(el).borderTopLeftRadius)).toBe("0px");
			await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", "https://tristantimblin.dev/txt/subhumans/");
		});

		test("the sheets are out of the sitemap", async ({ request }) => {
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
	// THE WRITING TRAY (ChatLayout's peek, ChatTrayLayout, src/chat/sheet.ts,
	// tray.ts, page.ts): docked at the foot of /chat as a peek; open, the
	// index (/chat/writing/) and the posts picked from it swap inside it;
	// closed, it goes back down to the peek, the chat as left.
	test.describe("the writing tray", () => {
		const peek = (page: Page) => page.getByRole("link", { name: /^Open the writing/ });
		const sheet = (page: Page) => page.locator("[data-sheet]");
		const rows = (page: Page) => page.locator("[data-writing-row]");
		const motion = (page: Page) => page.locator("html");
		const keep = (page: Page) => page.evaluate(() => ((window as unknown as { __kept: boolean }).__kept = true));
		const kept = (page: Page) => page.evaluate(() => (window as unknown as { __kept?: boolean }).__kept === true);
		/** The move to an open (or closed) tray is over: the new page is in, and
		 *  its view transition's pictures no longer cover it. */
		async function settled(page: Page, open: boolean) {
			await expect(sheet(page)).toHaveCount(open ? 1 : 0);
			await expect(page.locator("html")).not.toHaveAttribute("data-astro-transition", /.*/);
		}

		/** The peek's box clears the prompt line's and the suggestions'. */
		async function clearOfThePeek(page: Page) {
			const p = (await peek(page).boundingBox())!;
			const vh = page.viewportSize()!.height;
			expect(Math.round(p.y + p.height)).toBe(vh);
			expect(p.height).toBeLessThan(80);
			for (const sel of ["#chat-form", "#chat-suggest"]) {
				const b = (await page.locator(sel).boundingBox())!;
				expect(b.y + b.height, `${sel} ends above the peek`).toBeLessThanOrEqual(p.y + 0.5);
			}
			// With an answer drawn and scrolled to its foot, the transcript's
			// last line is above it too.
			await page.locator("#chat-suggest button", { hasText: "help" }).click();
			await expect(log(page)).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
			await page.locator("#chat-scroll").evaluate((el) => (el.scrollTop = el.scrollHeight));
			const last = (await log(page).locator(".chat-turn").last().boundingBox())!;
			expect(last.y + last.height).toBeLessThanOrEqual(p.y);
		}

		test("docked at the foot of /chat: a labelled link that covers nothing", async ({ page }) => {
			await open(page);
			await expect(peek(page)).toBeVisible();
			await expect(peek(page)).toHaveAttribute("href", "/chat/writing/");
			await expect(peek(page)).toContainText(/^writing · \d+ posts?$/);
			const look = await peek(page).evaluate((el) => {
				const s = getComputedStyle(el);
				return { radius: s.borderTopLeftRadius, shadow: s.boxShadow, name: s.viewTransitionName };
			});
			expect(look.radius).not.toBe("0px");
			expect(look.shadow).not.toBe("none");
			expect(look.name).toBe("chat-sheet");
			await clearOfThePeek(page);
		});

		test("at 390px the peek still clears the prompt line and the suggestions", async ({ page }) => {
			await page.setViewportSize({ width: 390, height: 844 });
			await open(page);
			await clearOfThePeek(page);
			expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
		});

		test("open → the index; pick → the post inside the tray; Back → the index; Back → the peek, the chat as left", async ({ page }) => {
			await open(page);
			const before = await log(page).innerHTML();
			await keep(page);
			await peek(page).click();
			await expect(page).toHaveURL(/\/chat\/writing\/$/);
			await expect(motion(page)).toHaveAttribute("data-sheet-motion", "up");
			await expect(sheet(page)).toBeVisible();
			await expect(page.getByRole("heading", { level: 1, name: "Writing" })).toBeVisible();
			// Every post, newest first, numbered, each a link into the tray.
			const n = await rows(page).count();
			expect(n).toBeGreaterThan(1);
			const latest = latestPost();
			await expect(rows(page).first()).toHaveAttribute("href", `/chat/${latest.slug}/`);
			await expect(rows(page).first()).toContainText(latest.title);
			await expect(rows(page).first()).toContainText(`txt / ${String(n).padStart(3, "0")}`);
			// The chat stays behind it, kept and inert.
			await expect(page.locator("[data-sheet-backdrop] .chat-page")).toHaveCount(1);
			expect(await kept(page)).toBe(true);

			await rows(page).nth(1).click();
			await expect(page).toHaveURL(/\/chat\/[a-z0-9-]+\/$/);
			await expect(motion(page)).toHaveAttribute("data-sheet-motion", "next");
			await expect(sheet(page)).toHaveCount(1);
			await expect(page.locator(".post__prose")).toBeVisible();
			await expect(page.getByRole("link", { name: "Back to the writing" })).toBeVisible();
			expect(await kept(page)).toBe(true);

			await page.goBack();
			await expect(page).toHaveURL(/\/chat\/writing\/$/);
			await expect(motion(page)).toHaveAttribute("data-sheet-motion", "prev");
			await expect(rows(page).first()).toBeVisible();

			await page.goBack();
			await expect(page).toHaveURL(/\/chat\/$/);
			await expect(motion(page)).toHaveAttribute("data-sheet-motion", "down");
			await expect(sheet(page)).toHaveCount(0);
			await expect(peek(page)).toBeVisible();
			expect(await kept(page)).toBe(true);
			expect(await log(page).innerHTML()).toBe(before);
		});

		test("the tray's ← goes Back to the index a post was picked from; × from any depth closes to the peek", async ({ page }) => {
			await open(page);
			await keep(page);
			await peek(page).focus();
			await page.keyboard.press("Enter");
			await expect(page).toHaveURL(/\/chat\/writing\/$/);
			await rows(page).first().click();
			await expect(page.locator(".post__prose")).toBeVisible();
			await page.getByRole("link", { name: "Back to the writing" }).click();
			await expect(page).toHaveURL(/\/chat\/writing\/$/);
			// Back, not a new entry: Forward is the post again.
			await page.goForward();
			await expect(page.locator(".post__prose")).toBeVisible();
			await page.getByRole("link", { name: "Back to the chat" }).click();
			await expect(page).toHaveURL(/\/chat\/$/);
			await expect(peek(page)).toBeVisible();
			expect(await kept(page)).toBe(true);
			await expect(suggestBar(page).getByRole("button").first()).toBeVisible();
		});

		test("Esc, the scrim and a drag down close it; a drag up on the peek opens it", async ({ page }) => {
			await open(page);
			await peek(page).click();
			await expect(sheet(page)).toBeVisible();
			await page.keyboard.press("Escape");
			await expect(page).toHaveURL(/\/chat\/$/);
			await settled(page, false);

			// A drag up on the peek.
			const p = (await peek(page).boundingBox())!;
			await page.mouse.move(p.x + p.width / 2, p.y + p.height / 2);
			await page.mouse.down();
			await page.mouse.move(p.x + p.width / 2, p.y - 80, { steps: 5 });
			await page.mouse.up();
			await settled(page, true);

			// A tap on the scrim, above the tray.
			await page.mouse.click(10, 10);
			await expect(page).toHaveURL(/\/chat\/$/);
			await settled(page, false);

			// A drag down on the bar.
			await peek(page).click();
			await settled(page, true);
			const bar = (await page.locator("[data-sheet-bar]").boundingBox())!;
			await page.mouse.move(bar.x + bar.width / 2, bar.y + bar.height / 2);
			await page.mouse.down();
			await page.mouse.move(bar.x + bar.width / 2, bar.y + 200, { steps: 5 });
			await page.mouse.up();
			await expect(page).toHaveURL(/\/chat\/$/);
			await expect(peek(page)).toBeVisible();
		});

		test("closes even before the arriving page's scripts have loaded (a slow network or runner)", async ({ page }) => {
			await open(page);
			// From here on, every script chunk comes late: the tray is on screen
			// well before its own page's script runs.
			await page.route(/\/_astro\/.*\.js$/, async (route) => {
				await new Promise((r) => setTimeout(r, 1500));
				await route.continue();
			});
			await peek(page).click();
			await expect(sheet(page)).toBeVisible();
			await page.keyboard.press("Escape");
			await expect(page).toHaveURL(/\/chat\/$/, { timeout: 3000 });
			await settled(page, false);
			await peek(page).click();
			await settled(page, true);
			await rows(page).first().click();
			await expect(page.locator(".post__prose")).toBeVisible();
			await page.getByRole("link", { name: "Back to the chat" }).click();
			await expect(page).toHaveURL(/\/chat\/$/, { timeout: 3000 });
			// Back, not a new entry: the history before /chat is the test's own start.
			await expect(peek(page)).toBeVisible();
		});

		test("loaded directly: the index over the chat's ground, canonical to /txt/, counted as /txt/; × goes to /chat", async ({ page }) => {
			await page.route(SSE, (route) => route.abort());
			await page.goto("/chat/writing/");
			await expect(sheet(page)).toBeVisible();
			await expect(rows(page).first()).toBeVisible();
			await expect(page.locator("[data-sheet-backdrop] .chat-page")).toHaveCount(0);
			await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", "https://tristantimblin.dev/txt/");
			await expect(page.locator('meta[name="hit-path"]')).toHaveAttribute("content", "/txt/");
			// The peek's count is the index's.
			const n = await rows(page).count();
			await page.getByRole("link", { name: "Back to the chat" }).click();
			await expect(page).toHaveURL(/\/chat\/$/);
			await expect(peek(page)).toContainText(`writing · ${n} posts`);
			await expect(suggestBar(page).getByRole("button").first()).toBeVisible({ timeout: 15_000 });
		});

		test("a post loaded directly: its ← goes on to the index, in the tray", async ({ page }) => {
			await page.goto("/chat/subhumans/");
			await page.getByRole("link", { name: "Back to the writing" }).click();
			await expect(page).toHaveURL(/\/chat\/writing\/$/);
			await expect(motion(page)).toHaveAttribute("data-sheet-motion", "prev");
			await expect(rows(page).first()).toBeVisible();
		});

		test("reduced motion: the tray opens and closes, without moving", async ({ page }) => {
			await page.emulateMedia({ reducedMotion: "reduce" });
			await open(page);
			await peek(page).click();
			await expect(rows(page).first()).toBeVisible();
			const still = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--duration-settle").trim());
			expect(["0s", "0ms"]).toContain(still);
			await rows(page).first().click();
			await expect(page.locator(".post__prose")).toBeVisible();
			await page.keyboard.press("Escape");
			await expect(page).toHaveURL(/\/chat\/$/);
			await expect(peek(page)).toBeVisible();
		});

		test("at 390px the index reads with no sideways scroll", async ({ page }) => {
			await page.setViewportSize({ width: 390, height: 844 });
			await open(page);
			await peek(page).click();
			await expect(rows(page).first()).toBeVisible();
			expect(await page.locator("[data-sheet-scroll]").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
		});
	});

	test.describe("the look and its session", () => {
		const preset = (page: Page) => page.locator("html").getAttribute("data-preset");

		test("starts on paper; set_theme puts the page in night, gives it a link, and the link opens in night", async ({ page, browser }) => {
			await open(page);
			expect(await preset(page)).toBe("paper");
			await askTyped(page, "theme night");
			const card = log(page).getByRole("figure", { name: "theme" });
			await expect(card).toBeVisible({ timeout: 15_000 });
			await expect(card).toContainText("night");
			await expect(card).toContainText("on this link for 24 hours");
			await expect(page.locator("html")).toHaveAttribute("data-preset", "night");
			await expect(page).toHaveURL(/\/chat\/\?s=[A-Za-z0-9_-]{22}$/);
			// The paper itself changed, from the tokens.
			await expect.poll(() => page.locator(".chat-page").evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(16, 19, 26)");
			// Someone else with the link sees it too.
			const other = await browser.newPage();
			await other.addInitScript((url) => ((window as { __chatAskUrl?: string }).__chatAskUrl = url), ASK);
			await other.goto(page.url());
			await expect(other.locator("html")).toHaveAttribute("data-preset", "night", { timeout: 15_000 });
			await other.close();
		});

		test("the next question carries the session; clear leaves it: paper, and no ?s", async ({ page }) => {
			await open(page);
			const bodies: { session?: string }[] = [];
			page.on("request", (r) => {
				if (r.url() === `${ASK}/ask`) bodies.push(r.postDataJSON() as { session?: string });
			});
			await askTyped(page, "theme matcha");
			await expect(page.locator("html")).toHaveAttribute("data-preset", "matcha", { timeout: 15_000 });
			await expect(log(page)).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
			const id = new URL(page.url()).searchParams.get("s");
			await askTyped(page, "reset the theme");
			await expect(page.locator("html")).toHaveAttribute("data-preset", "paper", { timeout: 15_000 });
			await expect(log(page)).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
			expect(bodies[1]!.session).toBe(id);
			await askTyped(page, "theme sky");
			await expect(page.locator("html")).toHaveAttribute("data-preset", "sky", { timeout: 15_000 });
			await expect(log(page)).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
			await askTyped(page, "clear");
			await expect(page.locator("html")).toHaveAttribute("data-preset", "paper");
			await expect(page).toHaveURL(/\/chat\/$/);
		});

		test("a link to a session that has expired (or never was) opens on paper, without the ?s", async ({ page }) => {
			await page.route(SSE, (route) => route.abort());
			await page.goto("/chat/?s=AAAAAAAAAAAAAAAAAAAAAA");
			await expect(page).toHaveURL(/\/chat\/$/, { timeout: 15_000 });
			expect(await preset(page)).toBe("paper");
		});
	});

	test.describe("the prompt's config, as Powerlevel10k's", () => {
		const html = (page: Page) => page.locator("html");

		test("p10k configure asks here, then sends one command: rainbow, one line, orange, not transient; the link opens in it", async ({ page, browser }) => {
			await open(page);
			await expect(html(page)).toHaveAttribute("data-p10k-style", "lean");
			await askTyped(page, "p10k configure");
			await expect(page.getByRole("group", { name: "Prompt Style" })).toBeVisible();
			for (const key of ["2", "1", "1", "n"]) {
				await page.keyboard.press(key);
			}
			await expect(turns(page).nth(1).locator(".chat-echo")).toContainText("p10k configure --style rainbow --lines 1 --transient off --accent 208", { timeout: 15_000 });
			await expect(log(page).getByRole("figure", { name: "~/.p10k.zsh" })).toBeVisible({ timeout: 15_000 });
			await expect(html(page)).toHaveAttribute("data-p10k-style", "rainbow");
			await expect(html(page)).toHaveAttribute("data-p10k-lines", "1");
			await expect(html(page)).toHaveAttribute("data-p10k-transient", "off");
			await expect(html(page)).toHaveAttribute("data-p10k-accent", "208");
			// ❯ takes the colour, held dark enough to read on paper.
			const lightness = await page.locator(".chat-form .chat-prompt").evaluate((el) => getComputedStyle(el).color);
			expect(lightness).toMatch(/^oklch\(0\.55 /);
			// One line: no status line's right side, no bracket.
			await expect(page.locator("[data-seg-clock]")).toBeHidden();
			// Not transient: an answered question keeps its whole prompt.
			expect(await turns(page).first().locator(".chat-prompt").evaluate((el) => getComputedStyle(el, "::before").content)).toContain("guest@tristan");
			await expect(page).toHaveURL(/\?s=[A-Za-z0-9_-]{22}$/);
			const other = await browser.newPage();
			await other.addInitScript((url) => ((window as { __chatAskUrl?: string }).__chatAskUrl = url), ASK);
			await other.goto(page.url());
			await expect(other.locator("html")).toHaveAttribute("data-p10k-style", "rainbow", { timeout: 15_000 });
			await other.close();
		});

		test("typeset sets one; cat ~/.p10k.zsh reads it back without asking; q quits the wizard; clear resets", async ({ page }) => {
			await open(page);
			const asked: string[] = [];
			page.on("request", (r) => {
				if (r.url() === `${ASK}/ask`) asked.push((r.postDataJSON() as { q: string }).q);
			});
			await askTyped(page, "typeset -g POWERLEVEL9K_PROMPT_CHAR_OK_VIINS_FOREGROUND=39");
			await expect(html(page)).toHaveAttribute("data-p10k-accent", "39", { timeout: 15_000 });
			await expect(log(page)).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
			await askTyped(page, "cat ~/.p10k.zsh");
			const card = turns(page).nth(1).getByRole("figure", { name: "~/.p10k.zsh" });
			await expect(card).toContainText("POWERLEVEL9K_PROMPT_CHAR_OK_VIINS_FOREGROUND");
			await expect(card).toContainText("39");
			await askTyped(page, "p10k configure");
			await expect(page.getByRole("group", { name: "Prompt Style" })).toBeVisible();
			await page.keyboard.press("q");
			await expect(turns(page).nth(2)).toContainText("Quit and do nothing.");
			await expect(log(page)).toHaveAttribute("aria-busy", "false");
			expect(asked).toHaveLength(1);
			await askTyped(page, "clear");
			await expect.poll(() => html(page).getAttribute("data-p10k-accent")).toBeNull();
			await expect(html(page)).toHaveAttribute("data-p10k-style", "lean");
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

	test.describe("the first steps: emoji before words", () => {
		// A first visit: nothing sent yet (this init script runs after the
		// suite's, which opens typing).
		test.beforeEach(({ page }) => page.addInitScript(() => localStorage.removeItem("chat-voice")));
		const row = (page: Page) => page.getByRole("navigation", { name: "Ask in emoji" });
		const lastAnswer = (page: Page) => turns(page).last().locator(".chat-answer");

		test("tap, then emoji only, then words: each answer says a little more", async ({ page }) => {
			const asked: unknown[] = [];
			page.on("request", (r) => {
				if (r.url() === `${ASK}/ask`) asked.push(r.postDataJSON());
			});
			await page.goto("/chat/");
			// The prompt line holds the keys, not an input; no suggestions.
			await expect(row(page).getByRole("button", { name: "how far have you biked?" })).toHaveText("🚲");
			await expect(page.locator("#chat-form").getByRole("navigation", { name: "Ask in emoji" })).toBeVisible();
			await expect(input(page)).toBeHidden();
			await expect(suggestBar(page)).toBeHidden();
			// A letter key points at the row.
			await page.keyboard.press("h");
			await expect(page.locator("[data-chat-nudge]")).toHaveText("🙅⌨️ 👆");
			// Step 0: the mood alone, and no tool line.
			await row(page).getByRole("button", { name: "how far have you biked?" }).click();
			await expect(lastAnswer(page).locator(".chat-text")).toHaveText("🚲💨📈", { timeout: 15_000 });
			await expect(lastAnswer(page).locator(".chat-tool")).toBeHidden();
			await expect(log(page)).toHaveAttribute("aria-busy", "false");
			// The input takes the keys' place, for emoji: words are answered
			// here and never sent.
			await expect(input(page)).toBeVisible();
			await expect(row(page)).toBeHidden();
			await expect(input(page)).toHaveAttribute("placeholder", /^😀⌨️/);
			await input(page).fill("hello");
			await input(page).press("Enter");
			await expect(lastAnswer(page)).toHaveText("😀❓");
			expect(asked).toHaveLength(1);
			// Step 1: the key and a word.
			await input(page).fill("🎧");
			await input(page).press("Enter");
			await expect(lastAnswer(page).locator(".chat-text")).toHaveText("🎧 now", { timeout: 15_000 });
			await expect(log(page)).toHaveAttribute("aria-busy", "false");
			// Step 2: the card's headline and the key.
			await input(page).fill("🚲");
			await input(page).press("Enter");
			await expect(lastAnswer(page).locator(".chat-text")).toHaveText(/\S.* 🚲$/, { timeout: 15_000 });
			await expect(log(page)).toHaveAttribute("aria-busy", "false");
			expect(asked.map((b) => (b as { step?: number }).step)).toEqual([0, 1, 2]);
			// Typing is open: the suggestions come, and it's kept.
			await expect(suggestBar(page)).toBeVisible();
			await expect(input(page)).not.toHaveAttribute("placeholder", /😀/);
			expect(await page.evaluate(() => localStorage.getItem("chat-voice"))).toBe("3");
		});

		test("the 🎨 key asks for the next preset", async ({ page }) => {
			await page.goto("/chat/");
			await row(page).getByRole("button", { name: "theme night" }).click();
			await expect(page.locator("html")).toHaveAttribute("data-preset", "night", { timeout: 15_000 });
			await expect(lastAnswer(page).locator(".chat-text")).toHaveText("🎨✅");
			await expect(turns(page).last().locator(".chat-question")).toHaveText("🎨🌙");
		});
	});

	test("the agent card: the /chat agent for A2A, every tool a skill", async ({ request }) => {
		const res = await request.get("/.well-known/agent-card.json");
		expect(res.ok()).toBe(true);
		const card = (await res.json()) as { name: string; url: string; protocolVersion: string; skills: { id: string; tags: string[] }[] };
		expect(card.protocolVersion).toBe("0.3.0");
		expect(card.url).toMatch(/\/a2a$/);
		expect(card.skills.map((s) => s.id)).toEqual(expect.arrayContaining(["rides", "now_playing", "profile", "set_theme"]));
		expect(card.skills.find((s) => s.id === "set_theme")!.tags).toContain("write");
	});
});
