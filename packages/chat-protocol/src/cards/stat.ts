// kind "stat" v1: a headline figure with a little context. The headline is
// the point (552.3 mi, a song's title); a few secondary figures and a
// caption say what it's out of. Like every figure, the headline is
// `display` as said and, when it is a number, `value` (a song's title has
// none).
//
//   ╭┄ bay wheels · lifetime ┄┄┄┄┄╮
//   ┆ 552.3 mi                    ┆
//   ┆ rides 125 · average 12 mph  ┆
//   ┆ 12.3 mi in the last 7 days  ┆
//   ╰┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄╯

import { z } from "zod";
import { defineCard } from "./define";
import { HttpsUrl, StatFigure, WidgetName } from "./schema";

export const StatData = z.object({
	name: WidgetName.optional(),
	title: z.string().min(1),
	/** The headline as said: "552.3", or a song's title. */
	display: z.string().min(1),
	/** The headline as a number, when it is one: 552.3. */
	value: z.number().optional(),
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
export const statValue = (d: Pick<StatData, "display" | "unit">) => (d.unit ? `${d.display} ${d.unit}` : d.display);

export const stat = defineCard({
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
