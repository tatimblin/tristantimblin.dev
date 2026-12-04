import { BLOCKING_LISTENERS, ENGINE, SCROLL_SCRIPT_MS } from "./budgets";
import { DESKTOP, MOBILE, engine, expect, load, mountAll, observed, scrollTo, test, type CDPSession, type Page } from "./fixtures";

/**
 * A SCROLL STAYS ON THE COMPOSITOR'S SIDE. Nothing may block it (a non-passive
 * wheel or touch listener makes the compositor wait for the main thread on
 * every event), and nothing the page runs while it scrolls may hold the main
 * thread for a whole frame's budget.
 *
 * THE LONG-TASK BUDGET, AND WHY IT IS STABLE ON CI. A long task is measured in
 * milliseconds, and CI renders with SwiftShader, where a frame's raster and
 * WebGL work are many times slower than on a GPU. So this budget is held on
 * the SCRIPT time inside each long animation frame (the Long Animation Frames
 * API's per-script durations), not on the frame's duration: rendering is what
 * SwiftShader slows most, and its cost is held by count instead (the
 * layout/style-recalc ceiling below). Script slows with a slower CPU too, but
 * no frame of this pass comes near 50ms of it even throttled 6x
 * (PERF_CPU=6), so a widget whose wheel or scroll handler, or frame callback,
 * takes 50ms trips it on any machine and nothing else does.
 */

async function wheelPass(page: Page, cdp: CDPSession, device: "desktop" | "mobile") {
	if (device === "desktop") {
		await page.mouse.move(720, 450);
		for (let i = 0; i < 30; i++) {
			await page.mouse.wheel(0, 100);
			await page.waitForTimeout(40);
		}
	} else {
		// Four upward swipes of raw touch events, ~1900px/s, each released into a
		// fling. Not Input.synthesizeScrollGesture with a touch source: on Linux
		// headless Chromium (CI) that scrolls nothing at all, even on a bare page,
		// while dispatched touches scroll there as they do on macOS. They also run
		// the page's touchstart/touchmove listeners, which a scroll pass should.
		for (let i = 0; i < 4; i++) {
			await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 200, y: 700 }] });
			for (let s = 1; s <= 20; s++) {
				await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 200, y: 700 - 30 * s }] });
				await page.waitForTimeout(16);
			}
			await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
			await page.waitForTimeout(150);
		}
	}
	// Let the last of it (a fling) finish.
	await page.waitForTimeout(800);
}

for (const [device, use] of [
	["desktop", DESKTOP],
	["mobile", MOBILE],
] as const) {
	test.describe(device, () => {
		test.use(use);

		test("a scroll pass: no long script, bounded engine work", async ({ page, cdp }) => {
			await load(page);
			const start = await page.evaluate(() => performance.now());
			// DIAG (temporary): trace the pass.
			const events: any[] = [];
			cdp.on("Tracing.dataCollected", (e: any) => events.push(...e.value));
			const done = new Promise<void>((r) => cdp.once("Tracing.tracingComplete", () => r()));
			await cdp.send("Tracing.start", { categories: "devtools.timeline,disabled-by-default-devtools.timeline.invalidationTracking", transferMode: "ReportEvents" });
			const before = await engine(cdp);
			await wheelPass(page, cdp, device);
			const after = await engine(cdp);
			await cdp.send("Tracing.end");
			await done;
			{
				const d = (e: any) => e.args?.data ?? {};
				const tally = (name: string, key: (e: any) => string) => {
					const m = new Map<string, number>();
					for (const e of events) if (e.name === name) m.set(key(e), (m.get(key(e)) ?? 0) + 1);
					return [...m].sort((a, b) => b[1] - a[1]).slice(0, 12);
				};
				console.log(`DIAG2 ${device} engine`, JSON.stringify({ layouts: after.layouts - before.layouts, styles: after.styles - before.styles }), "Layout events", events.filter((e) => e.name === "Layout").length);
				console.log(`DIAG2 ${device} layout inv`, JSON.stringify(tally("LayoutInvalidationTracking", (e) => `${d(e).nodeName} :: ${d(e).reason}`)));
				console.log(`DIAG2 ${device} style inv`, JSON.stringify(tally("StyleRecalcInvalidationTracking", (e) => `${d(e).nodeName} :: ${d(e).reason}`)));
				console.log(`DIAG2 ${device} fn`, JSON.stringify(tally("FunctionCall", (e) => `${d(e).url?.split("/").pop()}:${d(e).lineNumber}:${d(e).functionName}`)));
				console.log(`DIAG2 ${device} scrollY`, await page.evaluate(() => scrollY));
			}
			const y = await page.evaluate(() => scrollY);
			// To the page's end or a thousand pixels, whichever is nearer: the desktop
			// page is shorter than one pass of the wheel now.
			const end = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
			expect(y, "the pass scrolled the page").toBeGreaterThanOrEqual(Math.min(1000, end - 2));

			const frames = await page.evaluate(
				(t0) =>
					(window as unknown as { __whoisPerf: { loafs: Array<{ t: number; d: number; scripts: Array<{ d: number; src: string; inv: string }> }> } }).__whoisPerf.loafs.filter(
						(l) => l.t >= t0,
					),
				start,
			);
			const script = frames.map((f) => ({
				ms: Math.round(f.scripts.reduce((a, s) => a + s.d, 0)),
				frame: Math.round(f.d),
				who: f.scripts.map((s) => `${s.src} ${s.inv} ${Math.round(s.d)}ms`),
			}));
			const worst = Math.max(0, ...script.map((s) => s.ms));
			observed("long animation frames during the pass", { count: frames.length, worstScriptMs: worst }, SCROLL_SCRIPT_MS);
			for (const s of script) {
				expect(s.ms, `a frame ran ${s.ms}ms of script during the scroll: ${s.who.join("; ")}`).toBeLessThan(SCROLL_SCRIPT_MS);
			}

			const work = { layouts: after.layouts - before.layouts, styles: after.styles - before.styles };
			observed("engine work, scroll pass", work, ENGINE.scroll[device]);
			expect(work.layouts, "layouts during the scroll pass").toBeLessThanOrEqual(ENGINE.scroll[device].layouts);
			expect(work.styles, "style recalcs during the scroll pass").toBeLessThanOrEqual(ENGINE.scroll[device].styles);
		});

		test("no scroll-blocking listeners but the allowlisted ones", async ({ page }) => {
			await load(page);
			await mountAll(page);
			await scrollTo(page, 0);
			const blocking = await page.evaluate(() => {
				type L = { target: string; type: string; passive: boolean; removed: boolean; src: string };
				const P = (window as unknown as { __whoisPerf: { listeners: L[] } }).__whoisPerf;
				return P.listeners
					// `src` "?" is no page script: Playwright's own injected hit-target
					// listeners.
					.filter((l) => !l.removed && !l.passive && l.src !== "?")
					.filter((l) => ["wheel", "mousewheel", "touchstart", "touchmove"].includes(l.type))
					.map((l) => ({ target: l.target, type: l.type, src: l.src }));
			});
			observed("non-passive wheel/touch listeners", blocking);
			for (const l of blocking) {
				const allowed = BLOCKING_LISTENERS.find((a) => a.type === l.type && a.target.test(l.target));
				expect(
					allowed,
					`a non-passive ${l.type} listener on ${l.target}, from ${l.src} (make it passive, or allowlist it in tests/perf/budgets.ts with why)`,
				).toBeDefined();
			}
		});
	});
}
