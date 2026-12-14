// kind "list" v1: a titled list of rows, each a label with an optional
// value (right-aligned, so figures line up), a dim detail, and a link.
//
//   ╭┄ bay wheels · last 7 days ┄╮
//   ┆ Dec 6        ·             ┆
//   ┆ Dec 7   1.2 mi             ┆
//   ┆ …                          ┆
//   ┆ 12.3 mi in all             ┆
//   ╰┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄╯

import { z } from "zod";
import { HttpsUrl } from "../core/url";
import { defineWidget } from "./define";
import { WidgetName } from "./stat";

/** The most rows a list carries; a longer one is a tool's job to page. */
export const MAX_LIST = 20;

export const ListItem = z.object({
	label: z.string().min(1),
	value: z.string().min(1).optional(),
	detail: z.string().min(1).optional(),
	href: HttpsUrl.optional(),
});

export const ListData = z.object({
	name: WidgetName.optional(),
	title: z.string().min(1),
	items: z.array(ListItem).max(MAX_LIST),
	caption: z.string().min(1).optional(),
});
export type ListData = z.infer<typeof ListData>;

export const list = defineWidget({
	kind: "list",
	v: 1,
	schema: ListData,
	// "bay wheels · last 7 days: Dec 6: ·, Dec 7: 1.2 mi (2 rides). 12.3 mi in all"
	text: (d) => {
		const rows = d.items.map((i) => `${i.label}${i.value ? `: ${i.value}` : ""}${i.detail ? ` (${i.detail})` : ""}`);
		return `${d.title}: ${rows.join(", ") || "none"}${d.caption ? `. ${d.caption}` : ""}`;
	},
});
