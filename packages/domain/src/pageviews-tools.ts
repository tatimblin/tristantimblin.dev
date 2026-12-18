// The data Worker's pageviews tool answers (data/src/pageviews/tools.ts), as
// zod schemas: the /ask Worker parses them at its edge
// (worker/src/sources/pageviews.ts) and the data Worker's contract test
// parses the real tools' answers with them (data/src/pageviews/pageviews.test.ts).
// The empty answer parses too. Apart from ./pageviews, which the site's
// client bundle imports and so carries no zod.

import { z } from "zod";
import { IsoDay } from "./schema";

const Visitors = z.number().int().min(0);

/** pageviews `trend({ days, by })`: site-wide visitors over the last `days`
 *  days collected, or all of them (`days: "all"`), by day, week or month.
 *  Nothing stored: the same keys, `from` and `through` null. */
export const PageviewsTrend = z.object({
	days: z.number().int().min(0),
	by: z.enum(["day", "week", "month"]),
	from: IsoDay.nullable(),
	through: IsoDay.nullable(),
	total: Visitors,
	/** Oldest first: `date`, `week` (its first day) or `month` ("2026-07"), by `by`. */
	series: z.array(
		z.union([
			z.object({ date: IsoDay, visitors: Visitors }),
			z.object({ week: IsoDay, visitors: Visitors }),
			z.object({ month: z.string().regex(/^\d{4}-\d{2}$/), visitors: Visitors }),
		]),
	),
});
export type PageviewsTrend = z.infer<typeof PageviewsTrend>;

/** pageviews `top({ window, kind, limit })`: the most-read posts and demos. */
export const PageviewsTop = z.object({
	window: z.enum(["7d", "30d", "90d", "365d", "all"]),
	kind: z.enum(["all", "txt", "demo"]),
	from: IsoDay.nullable(),
	through: IsoDay.nullable(),
	pages: z.array(z.object({ path: z.string().regex(/^\/(txt|demo)\/[^/]+\/$/), reads: Visitors })),
});
export type PageviewsTop = z.infer<typeof PageviewsTop>;
