// kind "list" v1: a titled list of rows, each a label with an optional
// value (right-aligned, so figures line up), a dim detail, and a link.
//
//   ╭┄ bay wheels · last 7 days ┄╮
//   ┆ Dec 6        ·             ┆
//   ┆ Dec 7   1.2 mi             ┆
//   ┆ …                          ┆
//   ┆ 12.3 mi in all             ┆
//   ╰┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄╯

import * as z from "zod/mini";
import { defineCard } from "./define";
import { HttpsUrl, WidgetName } from "./schema";

/** The most rows a list carries; a longer one is a tool's job to page. */
const MAX_LIST = 20;

export const ListItem = z.object({
	label: z.string().check(z.minLength(1)),
	value: z.optional(z.string().check(z.minLength(1))),
	detail: z.optional(z.string().check(z.minLength(1))),
	href: z.optional(HttpsUrl),
});

export const ListData = z.object({
	name: z.optional(WidgetName),
	title: z.string().check(z.minLength(1)),
	items: z.array(ListItem).check(z.maxLength(MAX_LIST)),
	caption: z.optional(z.string().check(z.minLength(1))),
});
export type ListData = z.infer<typeof ListData>;

export const list = defineCard({
	kind: "list",
	v: 1,
	schema: ListData,
	// "bay wheels · last 7 days: Dec 6: ·, Dec 7: 1.2 mi (2 rides). 12.3 mi in all"
	text: (d) => {
		const rows = d.items.map((i) => `${i.label}${i.value ? `: ${i.value}` : ""}${i.detail ? ` (${i.detail})` : ""}`);
		return `${d.title}: ${rows.join(", ") || "none"}${d.caption ? `. ${d.caption}` : ""}`;
	},
});
