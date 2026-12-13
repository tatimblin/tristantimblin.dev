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
import { cells, frame, inner, pad, truncate, type Row } from "./ansi";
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
	ansi: (d, ctx) => {
		const room = inner(ctx);
		const u = ctx.unicode;
		const lw0 = Math.max(0, ...d.items.map((i) => cells(i.label)));
		const vw0 = Math.max(0, ...d.items.map((i) => (i.value ? cells(i.value) : 0)));
		const more = vw0 > 0 || d.items.some((i) => i.detail);
		// The label column gets half the room when a value or detail follows.
		const lw = Math.min(lw0, more ? Math.max(1, Math.floor(room / 2)) : room);
		const vw = Math.min(vw0, Math.max(0, room - lw - 2));
		const rows: Row[] = d.items.map((it) => {
			const label = truncate(it.label, lw, u);
			const row: Row = [{ text: label, tone: it.href ? "link" : "plain", href: it.href }];
			if (vw > 0 || it.detail) row.push({ text: " ".repeat(lw - cells(label)) });
			if (vw > 0) row.push({ text: `  ${pad(truncate(it.value ?? "", vw, u), vw, true)}` });
			if (it.detail) row.push({ text: `  ${it.detail}`, tone: "dim" });
			return row;
		});
		if (!rows.length) rows.push([{ text: "none", tone: "dim" }]);
		if (d.caption) rows.push([{ text: d.caption, tone: "dim" }]);
		return frame(d.title, rows, ctx);
	},
});
