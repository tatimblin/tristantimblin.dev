// kind "stat" v1: a headline figure with a little context. The number is
// the point (552.3 mi, a song's title); a few secondary figures and a
// caption say what it's out of.
//
//   ╭┄ bay wheels · lifetime ┄┄┄┄┄╮
//   ┆ 552.3 mi                    ┆
//   ┆ rides 125 · average 12 mph  ┆
//   ┆ 12.3 mi in the last 7 days  ┆
//   ╰┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄╯

import { z } from "zod";
import { HttpsUrl } from "../core/url";
import { defineWidget } from "./define";

/** A styling hook: which source drew it (`biking`, `music`). Not content. */
export const WidgetName = z.string().regex(/^[a-z][a-z0-9-]*$/);

export const StatFigure = z.object({ label: z.string().min(1), value: z.string().min(1) });

export const StatData = z.object({
	name: WidgetName.optional(),
	title: z.string().min(1),
	/** The headline: "552.3", or a song's title. */
	value: z.string().min(1),
	/** Printed after the value: "mi". */
	unit: z.string().min(1).optional(),
	caption: z.string().min(1).optional(),
	/** A few secondary figures: rides, average speed. */
	items: z.array(StatFigure).max(4).optional(),
	/** Where the headline links. */
	href: HttpsUrl.optional(),
});
export type StatData = z.infer<typeof StatData>;

/** "552.3 mi", the headline with its unit. */
export const statValue = (d: Pick<StatData, "value" | "unit">) => (d.unit ? `${d.value} ${d.unit}` : d.value);

export const stat = defineWidget({
	kind: "stat",
	v: 1,
	schema: StatData,
	// "bay wheels · lifetime: 552.3 mi (12.3 mi in the last 7 days). rides: 125, average: 12 mph"
	text: (d) => {
		let s = `${d.title}: ${statValue(d)}`;
		if (d.caption) s += ` (${d.caption})`;
		if (d.items?.length) s += `. ${d.items.map((i) => `${i.label}: ${i.value}`).join(", ")}`;
		return s;
	},
});
