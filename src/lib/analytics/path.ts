/** The hosts whose views count: production only, never a preview deploy. */
const COUNTED_HOSTS: readonly string[] = ["tristantimblin.dev", "www.tristantimblin.dev"];

/**
 * Whether this browser should load GoatCounter at all. The script is never
 * injected on any other host (localhost, a *.pages.dev preview, a test
 * server), and never under automation: `navigator.webdriver` is true in
 * Playwright and every other WebDriver-driven browser.
 */
export function shouldCount(env: { hostname: string; webdriver?: boolean }): boolean {
	if (env.webdriver) return false;
	return COUNTED_HOSTS.includes(env.hostname.toLowerCase());
}
