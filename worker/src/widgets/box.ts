// kind "box" v1: the proof of concept's bare widget, a number, a caption and
// a short list. Superseded by stat and list; kept so a client or a cached
// answer that still has one draws it.

import { z } from "zod";
import { HttpsUrl } from "../core/url";
import { frame, inner, rowCells, type Row } from "./ansi";
import { defineWidget } from "./define";

/** One row of a box's short list. */
export const BoxItem = z.object({ label: z.string(), value: z.string() });

/** `name` says which box it is (`biking`, `music`), for styling. */
export const BoxData = z.object({
	name: z.string().regex(/^[a-z][a-z0-9-]*$/),
	title: z.string(),
	value: z.string(),
	caption: z.string().optional(),
	items: z.array(BoxItem).optional(),
	href: HttpsUrl.optional(),
});
export type BoxData = z.infer<typeof BoxData>;

/** A box as one plain line: "bay wheels · lifetime: 552.3 mi (125 rides). Dec 5: 1.2 mi, …". */
export function boxText(d: BoxData): string {
	let s = `${d.title}: ${d.value}`;
	if (d.caption) s += ` (${d.caption})`;
	if (d.items?.length) s += `. ${d.items.map((i) => `${i.label}: ${i.value}`).join(", ")}`;
	return s;
}

export const box = defineWidget({
	kind: "box",
	v: 1,
	schema: BoxData,
	text: boxText,
	ansi: (d, ctx) => {
		const rows: Row[] = [[{ text: d.value, tone: "bold", href: d.href }]];
		if (d.caption) rows.push([{ text: d.caption, tone: "dim" }]);
		if (d.items?.length) {
			const sep = ctx.unicode ? " · " : " / ";
			const one: Row = d.items.flatMap((it, i) => [...(i ? [{ text: sep, tone: "dim" as const }] : []), { text: `${it.label} ${it.value}` }]);
			if (rowCells(one) <= inner(ctx)) rows.push(one);
			else for (const it of d.items) rows.push([{ text: `${it.label} ${it.value}` }]);
		}
		return frame(d.title, rows, ctx);
	},
});
