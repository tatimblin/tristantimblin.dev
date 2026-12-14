// The zod pieces more than one card kind is built from, so a name, a date,
// a link or a labelled figure means the same thing on every card.

import { z } from "zod";

export { HttpsUrl } from "../url";

/** A styling hook: which source drew it (`biking`, `music`). Not content. */
export const WidgetName = z.string().regex(/^[a-z][a-z0-9-]*$/);

/** A day, "2026-11-21". */
export const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** A secondary figure, label and value as said: "rides", "125". */
export const StatFigure = z.object({ label: z.string().min(1), value: z.string().min(1) });

/** The span a figure covers. */
export const Window = z.object({
	/** As said: "this week", "the last 7 days", "November 2026". */
	label: z.string().min(1),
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
export const Slug = z.string().regex(/^[a-z0-9-]+$/);

/** A heading's id on the page. */
export const Anchor = z.string().regex(/^[\p{L}\p{N}_-]+$/u);
