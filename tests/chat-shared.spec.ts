import { PRESETS } from "@whois/chat-protocol/theme";
import { test, expect, type Browser, type BrowserContext, type Page } from "./fixtures/test";

/**
 * ONE CONVERSATION, EVERYONE ON ITS LINK (src/chat/shared.ts, look.ts; the
 * Worker's session, worker/src/session/). Every question runs in a session;
 * whoever opens its link (`/?s=<id>`) replays the conversation and its
 * theme, then sees every turn live as it streams, and can ask too, one turn
 * at a time. These run two browser contexts (two people) against the stub
 * /ask Worker that playwright.config.ts starts (worker/evals/stub.ts), whose
 * sessions and live sockets are real: nothing here is scripted but the
 * pace, which the stub reads from the body (`stubPaceMs`) to stream an
 * answer an event at a time, holding its turn as a model's would.
 */

const SSE = "https://spotify-stream-player-j2yxapx3oa-uk.a.run.app/**";
/** The stub Worker (PW_STUB_PORT, as playwright.config.ts starts it). */
const ASK = `http://127.0.0.1:${process.env.PW_STUB_PORT ?? 8797}`;

const log = (page: Page) => page.locator("#chat-log");
const turns = (page: Page) => log(page).locator(".chat-turn");
const input = (page: Page) => page.getByRole("textbox", { name: "Ask Tristan a question" });
const ready = (page: Page) => expect(log(page)).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
/** The turn that asked `q`. */
const turnOf = (page: Page, q: string) => turns(page).filter({ has: page.locator(".chat-question", { hasText: q }) });
const bike = (scope: ReturnType<typeof turnOf>) => scope.getByRole("figure", { name: /^bay wheels/ });
const LINK = /\/\?s=[A-Za-z0-9_-]{22}$/;

const themeVar = (page: Page, name = "--theme-paper") =>
	page.locator("html").evaluate((el, n) => {
		const [r, g, b] = getComputedStyle(el).getPropertyValue(n).match(/\d+/g)!.map(Number);
		return `#${[r, g, b].map((c) => c!.toString(16).padStart(2, "0")).join("")}`;
	}, name);

/** A person: their own context (storage, cookies) on the chat, pointed at
 *  the stub; `url`, when given, a link to open. Their questions stream at
 *  `paceMs` an event. */
async function person(browser: Browser, url = "/", paceMs = 0): Promise<{ context: BrowserContext; page: Page }> {
	const context = await browser.newContext({ baseURL: test.info().project.use.baseURL });
	await context.addInitScript((ask) => ((window as { __chatAskUrl?: string }).__chatAskUrl = ask), ASK);
	await context.route(SSE, (route) => route.abort());
	if (paceMs)
		await context.route(
			(u) => u.origin === ASK && u.pathname === "/ask",
			(route) => route.continue({ postData: JSON.stringify({ ...(route.request().postDataJSON() as object), stubPaceMs: paceMs }) }),
		);
	const page = await context.newPage();
	await page.goto(url);
	await expect(page.getByRole("navigation", { name: "Suggested questions" }).getByRole("button").first()).toBeVisible({ timeout: 15_000 });
	await ready(page);
	return { context, page };
}

async function ask(page: Page, q: string) {
	await input(page).fill(q);
	await input(page).press("Enter");
}

test.describe("a shared conversation", () => {
	test("two people on one link: one asks, the other sees the question, the answer stream in and its card; the other's follow-up shows for the first", async ({ browser }) => {
		const a = await person(browser, "/", 250);
		await ask(a.page, "theme night");
		await expect(a.page).toHaveURL(LINK, { timeout: 15_000 });
		await ready(a.page);
		const link = a.page.url();

		const b = await person(browser, link);
		// The conversation so far, replayed.
		await expect(turnOf(b.page, "theme night")).toHaveCount(1, { timeout: 15_000 });

		// A asks; B sees it as it streams: the question, the tool line still
		// running, then the card and the words, and the turn ends.
		await ask(a.page, "how far have you biked?");
		const live = turnOf(b.page, "how far have you biked?");
		await expect(live).toHaveCount(1, { timeout: 15_000 });
		await expect(live).toHaveClass(/is-running/);
		// Mid-answer (checked every frame): its tool line running, no card yet.
		await b.page.waitForFunction(() => {
			const t = [...document.querySelectorAll("#chat-log .chat-turn")].at(-1);
			return !!t?.querySelector('.chat-tool[data-state="running"]') && !t.querySelector(".chat-widget");
		});
		await expect(bike(live)).toBeVisible({ timeout: 15_000 });
		await expect(live.locator(".chat-text")).toContainText("miles");
		await expect(live).not.toHaveClass(/is-running/, { timeout: 15_000 });
		// The asker drew it once, from its own answer, not again from the socket.
		await ready(a.page);
		await expect(turnOf(a.page, "how far have you biked?")).toHaveCount(1);
		await expect(bike(turnOf(a.page, "how far have you biked?"))).toBeVisible();

		// B asks a follow-up in the same session; A sees it, and B's own turn is drawn once.
		const posted = b.page.waitForRequest((r) => r.url() === `${ASK}/ask`);
		await b.page.locator("#chat-suggest button", { hasText: "how much did you ride this week?" }).click();
		expect((await posted).postDataJSON()).toMatchObject({ session: new URL(link).searchParams.get("s") });
		await expect(turnOf(a.page, "how much did you ride this week?")).toHaveCount(1, { timeout: 15_000 });
		await expect(turnOf(a.page, "how much did you ride this week?").locator(".chat-widget")).toBeVisible({ timeout: 15_000 });
		await ready(b.page);
		await expect(turnOf(b.page, "how much did you ride this week?")).toHaveCount(1);
		// Everyone has the same conversation, in the same order.
		const qs = (p: Page) => turns(p).locator(".chat-question").allTextContents();
		await expect.poll(() => qs(a.page)).toEqual(["theme night", "how far have you biked?", "how much did you ride this week?"]);
		expect(await qs(b.page)).toEqual(await qs(a.page));
		await a.context.close();
		await b.context.close();
	});

	test("a fresh context on the link replays the conversation and paints its theme, without making it theirs", async ({ browser }) => {
		const a = await person(browser);
		await ask(a.page, "theme night");
		await expect(a.page).toHaveURL(LINK, { timeout: 15_000 });
		await ready(a.page);
		await a.page.locator("#chat-suggest button", { hasText: "how far have you biked?" }).first().click();
		await expect(bike(turnOf(a.page, "how far have you biked?"))).toBeVisible({ timeout: 15_000 });
		await ready(a.page);

		const c = await person(browser, a.page.url());
		await expect(turns(c.page)).toHaveCount(2, { timeout: 15_000 });
		await expect(turnOf(c.page, "theme night").locator('[data-kind="theme@2"]')).toBeVisible();
		await expect(bike(turnOf(c.page, "how far have you biked?"))).toBeVisible();
		// Whole at once, not typed out: the answer's words are all there.
		await expect(turnOf(c.page, "how far have you biked?").locator(".chat-text")).toContainText(/miles/);
		await expect(turns(c.page).locator(".is-running")).toHaveCount(0);
		await expect.poll(() => themeVar(c.page), { timeout: 15_000 }).toBe(PRESETS.night.paper);
		// The link's look paints; it isn't saved as theirs.
		expect(await c.page.evaluate(() => localStorage.getItem("theme"))).toBeNull();
		await a.context.close();
		await c.context.close();
	});

	test("a question asked while someone else's answer streams waits its turn, then goes", async ({ browser }) => {
		const a = await person(browser, "/", 300);
		await ask(a.page, "help");
		await expect(a.page).toHaveURL(LINK, { timeout: 15_000 });
		await ready(a.page);
		const b = await person(browser, a.page.url());

		await ask(a.page, "how far have you biked?");
		await expect(turnOf(b.page, "how far have you biked?")).toHaveClass(/is-running/, { timeout: 15_000 });
		// B asks meanwhile: it waits on the next line, unasked.
		await ask(b.page, "theme sky");
		const next = b.page.locator(".chat-queued");
		await expect(next).toBeVisible();
		await expect(next).toContainText("someone is asking…");
		await expect(next).toContainText("theme sky");
		await expect(turnOf(b.page, "theme sky")).toHaveCount(0);
		// A's turn ends; then B's goes, and both see it.
		await expect(turnOf(b.page, "how far have you biked?")).not.toHaveClass(/is-running/, { timeout: 15_000 });
		await expect(turnOf(b.page, "theme sky").locator('[data-kind="theme@2"]')).toBeVisible({ timeout: 15_000 });
		await expect(next).toBeHidden();
		await expect(turnOf(a.page, "theme sky").locator('[data-kind="theme@2"]')).toBeVisible({ timeout: 15_000 });
		await expect.poll(() => themeVar(a.page), { timeout: 15_000 }).toBe(PRESETS.sky.paper);
		const qs = (p: Page) => turns(p).locator(".chat-question").allTextContents();
		await expect.poll(() => qs(a.page)).toEqual(["help", "how far have you biked?", "theme sky"]);
		expect(await qs(b.page)).toEqual(await qs(a.page));
		await a.context.close();
		await b.context.close();
	});

	test("told busy by the Worker, the page waits, says so, and asks again", async ({ browser }) => {
		const a = await person(browser);
		let n = 0;
		// The first try is refused, as when someone else's turn began just before.
		await a.context.route(
			(u) => u.origin === ASK && u.pathname === "/ask",
			async (route) => {
				if (n++ > 0) return route.fallback();
				const body = ['{"type":"start","v":2,"id":"m1"}', '{"type":"busy","text":"Someone else on this link is asking right now."}', '{"type":"done"}'].join("\n") + "\n";
				return route.fulfill({ contentType: "application/x-ndjson", headers: { "access-control-allow-origin": "*" }, body });
			},
		);
		await ask(a.page, "how far have you biked?");
		await expect(a.page.locator(".chat-queued")).toContainText("someone is asking…");
		await expect(a.page.locator("#chat-status")).toHaveText(/Someone else on this link is asking/);
		await expect(bike(turnOf(a.page, "how far have you biked?"))).toBeVisible({ timeout: 15_000 });
		await expect(turnOf(a.page, "how far have you biked?")).toHaveCount(1);
		expect(n).toBe(2);
		await a.context.close();
	});

	test("the prompt alone, first in a conversation: the asker keeps their palette, and the link paints no paper over anyone's", async ({ browser }) => {
		const a = await person(browser);
		await a.page.evaluate((t) => localStorage.setItem("theme", JSON.stringify({ theme: t })), PRESETS.night);
		await a.page.reload();
		await ready(a.page);
		await ask(a.page, "p10k");
		await expect(a.page.locator("html")).toHaveAttribute("data-p10k-style", "rainbow", { timeout: 15_000 });
		await ready(a.page);
		expect(await themeVar(a.page)).toBe(PRESETS.night.paper);
		await expect(a.page).toHaveURL(LINK);
		const b = await person(browser);
		await b.page.evaluate((t) => localStorage.setItem("theme", JSON.stringify({ theme: t })), PRESETS.sky);
		await b.page.goto(a.page.url());
		await expect(turns(b.page)).toHaveCount(1, { timeout: 15_000 });
		await ready(b.page);
		expect(await themeVar(b.page)).toBe(PRESETS.sky.paper);
		await a.context.close();
		await b.context.close();
	});

	test("clear leaves the session: the next question starts a new one, and the old link keeps the old conversation", async ({ browser, request }) => {
		const a = await person(browser);
		await ask(a.page, "help");
		await expect(a.page).toHaveURL(LINK, { timeout: 15_000 });
		await ready(a.page);
		const old = new URL(a.page.url()).searchParams.get("s");
		await ask(a.page, "clear");
		await expect(a.page).toHaveURL(/\/$/);
		await expect(turns(a.page)).toHaveCount(0);
		await ask(a.page, "theme matcha");
		await expect(a.page).toHaveURL(LINK, { timeout: 15_000 });
		await ready(a.page);
		const fresh = new URL(a.page.url()).searchParams.get("s");
		expect(fresh).not.toBe(old);
		const kept = async (id: string | null) => ((await (await request.get(`${ASK}/session/${id}`)).json()) as { turns: { q: string }[] }).turns.map((t) => t.q);
		expect(await kept(old)).toEqual(["help"]);
		expect(await kept(fresh)).toEqual(["theme matcha"]);
		await a.context.close();
	});
});
