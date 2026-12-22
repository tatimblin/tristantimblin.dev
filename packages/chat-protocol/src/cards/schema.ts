// The zod pieces more than one card kind is built from, so a name, a date,
// a link or a labelled figure means the same thing on every card.

import * as z from "zod/mini";

export { HttpsUrl } from "../url";

/** A styling hook: which source drew it (`bike`, `music`). Not content. */
export const WidgetName = z.string().check(z.regex(/^[a-z][a-z0-9-]*$/));

/** A day, "2026-11-21". */
export const IsoDate = z.string().check(z.regex(/^\d{4}-\d{2}-\d{2}$/));

/** A secondary figure, label and value as said: "rides", "125". */
export const StatFigure = z.object({ label: z.string().check(z.minLength(1)), value: z.string().check(z.minLength(1)) });

/** The span a figure covers. */
export const Window = z.object({
	/** As said: "this week", "the last 7 days", "November 2026". */
	label: z.string().check(z.minLength(1)),
	/** The first and last days of the span the figure is for. */
	from: IsoDate,
	to: IsoDate,
	/** The last day the source has (hevy: yesterday). Before `to` when the
	 *  period isn't over. */
	through: IsoDate,
	/** A rolling span (the last 7 days), not a calendar one. */
	rolling: z.boolean(),
	/** The period isn't over: the figure is so far. */
	partial: z.boolean(),
});
export type Window = z.infer<typeof Window>;

/** A post's slug, as the site's urls carry it. */
export const Slug = z.string().check(z.regex(/^[a-z0-9-]+$/));

/** A heading's id on the page. */
export const Anchor = z.string().check(z.regex(/^[\p{L}\p{N}_-]+$/u));

/** What every part (../parts) carries beside its own fields: a `label`
 *  naming it in its card ("top artists"), and the `source` it came from,
 *  the tool's name (`rides`): what a card mixing sources says before each
 *  part's words. */
export const PartMeta = { label: z.optional(z.string().check(z.minLength(1))), source: z.optional(WidgetName) };
