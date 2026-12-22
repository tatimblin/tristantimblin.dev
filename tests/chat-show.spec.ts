import { execFileSync } from "node:child_process";
import { createServer, type Server } from "node:http";
import { test, expect, type Page } from "./fixtures/test";

/**
 * SHOW'S SWAP, ON A PHONE (CHAT_SHOW; worker/src/core/offers.ts). The
 * default card draws when its tool returns, the words type under it, and
 * then the model's show replaces the card in place (and removes any other
 * default). On an iPhone-sized screen, frame by frame: a card is always
 * there (never a frame with none, or with both), the words under it hold
 * still when the swap keeps its height, and the card itself never shifts
 * (its layout-shift score). The turn is the Worker's own, answered on the
 * stub data by tests/fixtures/show-turn.ts, and streamed a little at a time
 * as a Worker would.
 */

const SSE = "https://spotify-stream-player-j2yxapx3oa-uk.a.run.app/**";
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true };

/** The Worker's events for the turn, one NDJSON line each, `ms` apart,
 *  held before event `hold` (show's first) until `release` is called, so
 *  the test sees the default card before the swap whatever the runner's
 *  speed. */
function serve(events: object[], ms: number, hold: number): Promise<{ url: string; server: Server; release: () => void }> {
	let release = () => {};
	const held = new Promise<void>((ok) => (release = ok));
	const server = createServer((req, res) => {
		const cors = { "access-control-allow-origin": req.headers.origin ?? "*", "access-control-allow-headers": "content-type", vary: "origin" };
		if (req.method === "OPTIONS") return void res.writeHead(204, cors).end();
		res.writeHead(200, { ...cors, "content-type": "application/x-ndjson" });
		let i = 0;
		const next = () => {
			if (i >= events.length) return void res.end();
			if (i === hold) {
				hold = -1;
				return void held.then(next);
			}
			res.write(`${JSON.stringify(events[i++])}\n`);
			setTimeout(next, ms);
		};
		next();
	});
	return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok({ url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, server, release })));
}

/** Watches the answer every frame: how many cards, the first one's title,
 *  where the words start; and every layout shift, by what moved. */
const watch = (page: Page) =>
	page.evaluate(() => {
		const w = window as unknown as { __frames: { cards: number; title: string; words: number | null }[]; __shifts: { value: number; card: boolean }[] };
		w.__frames = [];
		w.__shifts = [];
		new PerformanceObserver((list) => {
			for (const e of list.getEntries() as (PerformanceEntry & { value: number; sources?: { node?: Node }[] })[])
				w.__shifts.push({ value: e.value, card: (e.sources ?? []).some((s) => !!s.node && !!(s.node as Element).closest?.(".chat-slot")) });
		}).observe({ type: "layout-shift", buffered: false });
		const tick = () => {
			const answer = [...document.querySelectorAll(".chat-turn")].at(-1)?.querySelector(".chat-answer");
			const cards = answer ? [...answer.querySelectorAll(".chat-slot")] : [];
			const words = answer?.querySelector(".chat-text[data-by]")?.getBoundingClientRect().top ?? null;
			if (cards.length) w.__frames.push({ cards: cards.length, title: cards[0]!.querySelector("figcaption")?.textContent ?? "", words });
			requestAnimationFrame(tick);
		};
		requestAnimationFrame(tick);
	});

for (const kind of ["one source", "mixed"] as const)
	test.describe(`show's swap on a phone: ${kind}`, () => {
		test.use(PHONE);
		test("the card is replaced in place: always one card, no frame without, and the card never shifts", async ({ page }, info) => {
			const events = JSON.parse(execFileSync("bun", ["tests/fixtures/show-turn.ts", ...(kind === "mixed" ? ["mixed"] : [])], { encoding: "utf8" })) as { type: string; data?: { title?: string } }[];
			const last = events.filter((e) => e.type === "widget").at(-1)!.data!.title!;
			const first = events.find((e) => e.type === "widget")!.data!.title!;
			// Show's events come right after the words.
			const hold = events.findLastIndex((e) => e.type === "text") + 1;
			const { url, server, release } = await serve(events, 150, hold);
			try {
				await page.route(SSE, (route) => route.abort());
				await page.addInitScript((u) => ((window as { __chatAskUrl?: string }).__chatAskUrl = u), url);
				await page.goto("/");
				const box = page.getByRole("textbox", { name: "Ask Tristan a question" });
				await expect(box).toBeVisible({ timeout: 15_000 });
				await watch(page);
				await box.fill("how was your riding this week?");
				await box.press("Enter");
				const card = page.locator("#chat-log .chat-turn").last().getByRole("figure");
				await expect(card.first()).toHaveAccessibleName(first);
				await expect(page.locator("#chat-log .chat-turn").last().locator(".chat-text[data-by]")).not.toBeEmpty();
				await page.locator("#chat-log").screenshot({ path: info.outputPath("before.png") });
				release();
				await expect(card).toHaveCount(1);
				await expect(card).toHaveAccessibleName(last, { timeout: 10_000 });
				await page.locator("#chat-log").screenshot({ path: info.outputPath("after.png") });
				const { frames, shifts } = await page.evaluate(() => {
					const w = window as unknown as { __frames: { cards: number; title: string; words: number | null }[]; __shifts: { value: number; card: boolean }[] };
					return { frames: w.__frames, shifts: w.__shifts };
				});
				// From the first card to the last: every frame has a card, the
				// default until the swap's frame, then the shown one; never a
				// frame between them with neither, or (mixed) one with three.
				const titles = [...new Set(frames.map((f) => f.title))];
				expect(titles).toEqual([first, last]);
				const at = frames.findIndex((f) => f.title === last);
				expect(frames.slice(at).every((f) => f.cards === 1)).toBe(true);
				const cardShift = shifts.filter((s) => s.card).reduce((n, s) => n + s.value, 0);
				const all = shifts.reduce((n, s) => n + s.value, 0);
				// The words under the card move by the cards' difference in height,
				// once, in the swap's frame.
				const moved = frames[at]!.words !== null && at > 0 && frames[at - 1]!.words !== null ? frames[at]!.words! - frames[at - 1]!.words! : 0;
				info.annotations.push({ type: "swap", description: `${kind}: ${frames.length} frames with a card, swap at frame ${at}; card CLS ${cardShift.toFixed(4)}, page CLS ${all.toFixed(4)}; the words moved ${moved.toFixed(0)}px in the swap's frame` });
				console.log(info.annotations.at(-1)!.description);
				expect(cardShift).toBeLessThan(0.001);
			} finally {
				server.close();
			}
		});
	});
