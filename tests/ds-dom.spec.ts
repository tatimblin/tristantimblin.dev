import { test, expect } from "./fixtures/test";

/**
 * THE RUNTIME TWINS (theme/design-system/src/dom) can't drift from the Astro
 * components they copy. The /design-system catalogue's "Chat widgets"
 * section draws each chat widget twice from the same data: at build time
 * from the components, and in the browser by the chat's renderers
 * (src/chat/widgets) through the twins. Here each pair must be the same
 * tree: the same elements, classes (Astro's scoping ones aside),
 * attributes and text. Ids and what points at them are left out: the
 * runtime numbers its own.
 */

const PAGE = "/design-system/";

test("each chat widget's runtime twin is the tree its components render", async ({ page }) => {
	await page.goto(PAGE);
	const twins = page.locator("[data-twin]");
	const n = await twins.count();
	expect(n).toBeGreaterThanOrEqual(8);
	await expect(page.locator("[data-twin][data-drawn]")).toHaveCount(n);
	const pairs = await page.evaluate(() => {
		type Shape = string | { tag: string; attrs: string[]; kids: Shape[] };
		const shape = (node: Node): Shape | null => {
			if (node.nodeType === Node.TEXT_NODE) {
				const t = (node.nodeValue ?? "").replace(/\s+/g, " ").trim();
				return t || null;
			}
			if (!(node instanceof Element)) return null;
			const attrs = [...node.attributes]
				.filter((a) => !/^(data-astro-.*|id|aria-labelledby)$/.test(a.name))
				.map((a) =>
					a.name === "class"
						? `class=${a.value
								.split(/\s+/)
								.filter((c) => c && !c.startsWith("astro-"))
								.sort()
								.join(" ")}`
						: `${a.name}=${a.value}`,
				)
				.sort();
			const kids: Shape[] = [];
			for (const c of node.childNodes) {
				const s = shape(c);
				if (s === null) continue;
				// Adjacent runs of text are one run, however they were split.
				if (typeof s === "string" && typeof kids.at(-1) === "string") kids[kids.length - 1] += ` ${s}`;
				else kids.push(s);
			}
			return { tag: node.localName, attrs, kids };
		};
		return [...document.querySelectorAll<HTMLElement>("[data-twin]")].map((t) => {
			const side = (from: string) => t.querySelector(`[data-from=${from}]`)!.firstElementChild;
			const astro = side("astro");
			const dom = side("dom");
			return { key: t.dataset.twin, astro: astro && shape(astro), dom: dom && shape(dom) };
		});
	});
	for (const p of pairs) {
		expect(p.astro, p.key).not.toBeNull();
		expect(p.dom, p.key).toEqual(p.astro);
	}
});

test("a runtime widget is named by its title, as its build-time twin is", async ({ page }) => {
	await page.goto(PAGE);
	const twin = page.locator('[data-twin="stat-lifetime"]');
	await expect(twin.locator("[data-from=astro]").getByRole("figure", { name: "bay wheels · lifetime" })).toBeVisible();
	await expect(twin.locator("[data-from=dom]").getByRole("figure", { name: "bay wheels · lifetime" })).toBeVisible();
});

test("a quote card's runtime twin: Blockquotes, each with its words as Body and its section a link", async ({ page }) => {
	await page.goto(PAGE);
	const dom = page.locator('[data-twin="quote"] [data-from=dom]');
	const card = dom.getByRole("figure", { name: "Introducing sub-human: subagents, for humans" });
	await expect(card).toBeVisible();
	await expect(card.locator("blockquote.ds-blockquote")).toHaveCount(2);
	await expect(card.locator("blockquote .ds-body").first()).toContainText("It runs as a Claude Code hooks module");
	await expect(card.locator("blockquote footer a").first()).toHaveAttribute("href", "https://tristantimblin.dev/txt/subhumans/#how-its-built");
});

test("a one-line quote card's runtime twin: one Blockquote, its footer a real link to the post's sheet at the line", async ({ page }) => {
	await page.goto(PAGE);
	const card = page.locator('[data-twin="quote-line"] [data-from=dom]').getByRole("figure", { name: "txt / 011 · How it's built" });
	await expect(card).toBeVisible();
	await expect(card.locator("blockquote.ds-blockquote")).toHaveCount(1);
	await expect(card.locator("blockquote footer a")).toHaveAttribute("href", /^\/chat\/subhumans\/\?q=It%20runs%20as%20a%20Claude%20Code.+#how-its-built$/);
	await expect(card.locator("blockquote footer a")).not.toHaveAttribute("target", /.+/);
});
