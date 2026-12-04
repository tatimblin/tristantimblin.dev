// TEMPORARY diagnostic (not for merge): what lays out during the mobile
// scroll pass on CI. Records a timeline trace with invalidation tracking and
// logs the top sources.
import { MOBILE, engine, load, test } from "./fixtures";

test.describe("diag", () => {
	test.use(MOBILE);
	test("mobile scroll pass: who lays out", async ({ page, cdp }) => {
		await load(page);
		const events: any[] = [];
		cdp.on("Tracing.dataCollected", (e: any) => events.push(...e.value));
		const done = new Promise<void>((r) => cdp.once("Tracing.tracingComplete", () => r()));
		await cdp.send("Tracing.start", {
			categories: "devtools.timeline,disabled-by-default-devtools.timeline,disabled-by-default-devtools.timeline.invalidationTracking",
			transferMode: "ReportEvents",
		});
		const before = await engine(cdp);
		const hits: string[] = [];
		for (let i = 0; i < 4; i++) {
			hits.push(
				await page.evaluate(() => {
					const el = document.elementFromPoint(200, 700);
					const card = el?.closest("[class*='wx-']");
					return `${el?.tagName}.${(el as HTMLElement)?.className?.toString().slice(0, 40)} in ${card?.className?.toString().slice(0, 40)}`;
				}),
			);
			await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 200, y: 700 }] });
			for (let s = 1; s <= 20; s++) {
				await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 200, y: 700 - 30 * s }] });
				await page.waitForTimeout(16);
			}
			await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
			await page.waitForTimeout(150);
		}
		await page.waitForTimeout(800);
		const after = await engine(cdp);
		await cdp.send("Tracing.end");
		await done;
		const tally = (name: string, key: (e: any) => string) => {
			const m = new Map<string, number>();
			for (const e of events) if (e.name === name) m.set(key(e), (m.get(key(e)) ?? 0) + 1);
			return [...m].sort((a, b) => b[1] - a[1]).slice(0, 15);
		};
		const d = (e: any) => e.args?.data ?? {};
		console.log("DIAG engine", JSON.stringify({ layouts: after.layouts - before.layouts, styles: after.styles - before.styles }));
		console.log("DIAG touch targets", JSON.stringify(hits));
		console.log("DIAG Layout events", events.filter((e) => e.name === "Layout").length);
		console.log("DIAG layout invalidations", JSON.stringify(tally("LayoutInvalidationTracking", (e) => `${d(e).nodeName} :: ${d(e).reason}`)));
		console.log("DIAG style invalidations", JSON.stringify(tally("StyleRecalcInvalidationTracking", (e) => `${d(e).nodeName} :: ${d(e).reason}`)));
		console.log("DIAG schedule style", JSON.stringify(tally("ScheduleStyleInvalidationTracking", (e) => `${d(e).nodeName} :: ${d(e).invalidationSet ?? d(e).changedClass ?? d(e).changedAttribute ?? ""}`)));
		console.log("DIAG layout stacks", JSON.stringify(tally("Layout", (e) => JSON.stringify(e.args?.beginData?.stackTrace?.[0] ?? "none").slice(0, 160))));
		console.log("DIAG function calls", JSON.stringify(tally("FunctionCall", (e) => `${d(e).url?.split("/").pop()}:${d(e).lineNumber}:${d(e).functionName}`)));
	});
});
