// A chart part: 1 to 6 lines over time, each on its own scale (series@1's
// small multiples), or one line wide with its two ends labelled under it
// (`ends`, body@1's line). A chart's headline and stats are a figure part
// beside it.

import * as z from "zod/mini";
import { PartMeta } from "../cards/schema";
import { Series } from "../cards/series";

const Line = z.string().check(z.minLength(1));

export const ChartPart = z
	.object({
		type: z.literal("chart"),
		...PartMeta,
		series: z.array(Series).check(z.minLength(1), z.maxLength(6)),
		/** The line's two ends as said, under it: "Sep 22 · 195", "Dec 13 · 225". One series only. */
		ends: z.optional(z.tuple([Line, Line])),
	})
	.check(z.refine((p) => !p.ends || p.series.length === 1, "ends label one line"));
export type ChartPart = z.infer<typeof ChartPart>;
