import { defineConfig, devices } from "@playwright/test";

/**
 * The browser suite: the chat at / against a stub /ask Worker (tests/chat*.spec.ts),
 * /txt and the other live pages, and the frozen /2026 page's specs (its opener's
 * geometry, e.g. tests/home-opener.spec.ts, can only be confirmed by measuring
 * real boxes in a real engine).
 *
 * Serves the BUILT site via `astro preview` rather than the dev server, for two
 * reasons: `astro dev` daemonizes itself in Astro 7 (it returns immediately, which
 * Playwright reads as "the web server exited early"), and testing the build is what
 * catches minification hazards — e.g. the scroll-timeline longhands in
 * stories-heading, which a minifier silently folds into an invalid shorthand.
 */

/** The preview server's port: PW_PORT, else 4460 — never 4321, the dev server's
    (with reuseExistingServer, a suite on 4321 would quietly test the dev server). */
const PORT = Number(process.env.PW_PORT ?? 4460);

/** The stub /ask Worker's port (tests/chat.spec.ts): PW_STUB_PORT, else 8797. */
const STUB_PORT = Number(process.env.PW_STUB_PORT ?? 8797);

/** PW_PREBUILT=1: dist/ is already built (CI builds once, before its test steps). */
const BUILD = process.env.PW_PREBUILT ? "" : "bun run build && ";

export default defineConfig({
	testDir: "./tests",
	fullyParallel: true,
	forbidOnly: !!process.env.CI,
	retries: process.env.CI ? 1 : 0,
	reporter: process.env.CI ? "github" : "list",
	// tests/card-pixels.spec.ts's shots, in a baseline directory outside the repo.
	expect: { toHaveScreenshot: { pathTemplate: `${process.env.CARD_PIXELS_DIR}/{arg}{ext}` } },

	use: {
		baseURL: `http://localhost:${PORT}`,
		trace: "on-first-retry",
	},

	projects: [
		{
			name: "chromium",
			use: { ...devices["Desktop Chrome"] },
		},
	],

	webServer: [
		{
			// The root build: it copies the prebuilt fleet demo into public/ first.
			// The preview runs under Node, not `--bun`: Bun's node:http resets
			// about one kept-alive connection in a hundred, which the browser
			// retries but the `request` fixture reports as ECONNRESET.
			command: `${BUILD}bunx astro preview --port ${PORT}`,
			url: `http://localhost:${PORT}`,
			reuseExistingServer: !process.env.CI,
			timeout: 180_000,
		},
		{
			// The stub /ask Worker the chat's specs ask: the real request
			// handling with the AI off, on the site's data (worker/evals/stub.ts).
			command: `bun worker/evals/stub.ts --brain off --port ${STUB_PORT}`,
			port: STUB_PORT,
			reuseExistingServer: !process.env.CI,
		},
	],
});
