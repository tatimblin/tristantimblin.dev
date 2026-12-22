// A figure part: a headline (a number as said, or a song's title) with its
// unit, a few secondary figures, and the lines under them: the window the
// figure covers and a note. What stat@1 and tally@1 were, and the headline
// and stats over a chart, a grid or a body. `display` or `stats` is
// required: a calendar's figure is its stats alone.

import * as z from "zod/mini";
import { HttpsUrl, StatFigure, Window } from "../cards/schema";
import { windowLine } from "../cards/tally";

const Line = z.string().check(z.minLength(1));

export const FigurePart = z
	.object({
		type: z.literal("figure"),
		/** The headline as said: "552.3", "New Slang". */
		display: z.optional(Line),
		/** The headline as a number, when it is one. */
		value: z.optional(z.number()),
		/** Printed after the headline: "mi", "days trained". */
		unit: z.optional(Line),
		/** What's counted, when the unit doesn't say it: "commits" after "1,204 lines". */
		metric: z.optional(Line),
		/** The span the figure covers, and whether it is exactly it (tally@1's). */
		window: z.optional(Window),
		exact: z._default(z.boolean(), true),
		/** The same measure over a like-for-like period before; `delta` is value less compare's. */
		compare: z.optional(z.object({ label: Line, value: z.number().check(z.nonnegative()), display: Line, delta: z.number() })),
		/** A goal for the window. */
		target: z.optional(z.object({ label: Line, value: z.number().check(z.nonnegative()), display: Line })),
		/** A few secondary figures. */
		stats: z.optional(z.array(StatFigure).check(z.maxLength(4))),
		/** Where the headline links. */
		href: z.optional(HttpsUrl),
		/** A line under the figures: "12.3 mi in the last 7 days". */
		note: z.optional(Line),
	})
	.check(z.refine((p) => p.display !== undefined || !!p.stats?.length, "a figure has a headline or stats"));
/** As built; parsed, `exact` is filled in. */
export type FigurePart = z.input<typeof FigurePart>;

/** The window's line, after the metric: "commits · Nov 18 – Dec 17, rolling"
 *  (tally@1's). Unparsed, a missing `exact` says "not exact", as tally@1's did. */
export const figureWindow = (p: Pick<FigurePart, "metric" | "window" | "exact">) =>
	p.window ? [p.metric, windowLine({ window: p.window, exact: !!p.exact })].filter(Boolean).join(" · ") : undefined;
