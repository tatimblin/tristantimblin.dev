// A chart part: 1 to 6 lines over time, each on its own scale (series@1's
// small multiples), or one line wide with its two ends labelled under it
// (`ends`, body@1's line). A chart's headline and stats are a figure part
// beside it. `mode: "bars"` draws each series as bars instead, a point a
// bar (its `mark` tints it); a page that doesn't know it draws the line,
// and the words are the same either way.

import * as z from "zod/mini";
import { PartMeta } from "../cards/schema";
import { Series } from "../cards/series";

const Line = z.string().check(z.minLength(1));

export const ChartPart = z
	.object({
		type: z.literal("chart"),
		...PartMeta,
		series: z.array(Series).check(z.minLength(1), z.maxLength(6)),
		/** A line (the default) or a bar a point. */
		mode: z.optional(z.enum(["line", "bars"])),
		/** The line's two ends as said, under it: "Sep 22 · 195", "Dec 13 · 225". One series only. */
		ends: z.optional(z.tuple([Line, Line])),
	})
	.check(z.refine((p) => !p.ends || p.series.length === 1, "ends label one line"));
export type ChartPart = z.infer<typeof ChartPart>;
