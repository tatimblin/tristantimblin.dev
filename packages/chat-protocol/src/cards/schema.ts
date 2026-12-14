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
