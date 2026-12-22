// The only links any event or widget carries: absolute https URLs. Apart
// from events.ts so the widget kinds can use it without a cycle.

import * as z from "zod/mini";

/** True for an absolute https URL (surrounding spaces aside). */
const https = (s: string) => {
	try {
		return new URL(s).protocol === "https:";
	} catch {
		return false;
	}
};

/** An absolute https URL, trimmed: what `z.url({ protocol: /^https$/ })`
 *  checks, without bundling zod's string formats into the page. */
export const HttpsUrl = z.string().check(z.trim(), z.refine(https, "an https URL"));
export const isHttpsUrl = (s: unknown): s is string => HttpsUrl.safeParse(s).success;
