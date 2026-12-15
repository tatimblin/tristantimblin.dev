// The only links any event or widget carries: absolute https URLs. Apart
// from events.ts so the widget kinds can use it without a cycle.

import * as z from "zod/mini";

/** An absolute https URL. */
export const HttpsUrl = z.url({ protocol: /^https$/ });
export const isHttpsUrl = (s: unknown): s is string => HttpsUrl.safeParse(s).success;
