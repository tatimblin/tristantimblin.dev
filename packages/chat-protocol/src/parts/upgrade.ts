// The old kinds as frames: each kind@v's data mapped to a frame of parts.
// The Worker sends a kept old event (a stored session's, a moment's) as the
// card@1 it upgrades to (upgradeWidget), so the page draws only card@1;
// the design-system catalogue draws the old kinds' twins through it too.
// theme@2 and topics@1 stay their own kinds; card@1 is a frame already.
//
// An empty list@1 (or wrapped@1's empty lists) comes through here as
// `rows: []`, drawn "none".

import type * as z from "zod/mini";
import { body, calendar, CARDS, entries, film, list, series, stat, tally, track, wrapped, type DefinedCard } from "../cards";
import { lineEnds } from "../cards/body";
import { unitFor, metricAfter } from "../cards/tally";
import { wrappedLines, wrappedLists } from "../cards/wrapped";
import type { Frame } from "./frame";
import type { FigurePart } from "./figure";
import { filmRow } from "./rows";
import type { Part } from "./index";

type Upgrade = (data: unknown) => Frame;
const up = <S extends z.ZodMiniType>(card: DefinedCard<S>, fn: (d: z.output<S>) => Frame): [string, Upgrade] => [card.key, fn as Upgrade];

/** A frame of `parts` under the kind's title, then its caption. `name` is
 *  put back by upgradeWidget; a figure's `value` isn't carried (the page
 *  doesn't read it). */
const framed = (d: { title: string; caption?: string | string[] }, ...parts: Part[]): Frame => ({ title: d.title, parts, caption: d.caption });

/** A readout row ({ label }) as a row ({ title }). */
const titled = <R extends { label: string }>({ label, ...r }: R) => ({ title: label, ...r });

/** A figure from a headline and stats ({ label, display }), or none with neither. */
const heroOf = (d: { headline?: { display: string; unit?: string }; stats?: { label: string; display: string }[] }): FigurePart[] =>
	d.headline || d.stats?.length ? [{ type: "figure", ...d.headline, stats: d.stats?.map((s) => ({ label: s.label, value: s.display })) }] : [];

export const UPGRADE: ReadonlyMap<string, Upgrade> = new Map([
	up(stat, (d) => framed({ title: d.title }, { type: "figure", display: d.display, unit: d.unit, href: d.href, stats: d.items, note: d.caption })),
	up(tally, (d) =>
		framed(d, {
			type: "figure",
			display: d.display,
			unit: unitFor(d),
			metric: metricAfter(d) || undefined,
			window: d.window,
			exact: d.exact,
			compare: d.compare,
			target: d.target,
			stats: d.items,
			href: d.href,
		}),
	),
	up(list, (d) => framed(d, { type: "rows", rows: d.items.map(titled) })),
	up(entries, (d) => framed(d, { type: "rows", rows: d.rows.map(({ meta, ...r }) => ({ ...r, detail: meta })) })),
	up(wrapped, (d) => {
		const lines = [...wrappedLines(d), ...(d.caption ? [d.caption] : [])];
		return framed(
			{ title: d.title, caption: lines.length ? lines : undefined },
			{ type: "figure", display: d.display, unit: d.unit, stats: d.items },
			...wrappedLists(d).map((l): Part => ({ type: "rows", label: l.label, rows: l.rows.map(titled) })),
		);
	}),
	up(series, (d) => framed(d, ...heroOf(d), { type: "chart", series: d.series })),
	up(calendar, (d) => framed(d, { type: "grid", columns: d.columns, rows: d.rows, legend: d.legend }, ...heroOf(d))),
	up(body, ({ name: _, title, caption, line, ...d }) =>
		framed({ title, caption }, { type: "body", ...d }, ...(line ? [{ type: "chart" as const, series: [{ label: title, points: line.points }], ends: lineEnds(line) }] : [])),
	),
	up(track, ({ name: _, title, ...d }) => framed({ title }, { type: "track", ...d })),
	// One film, its poster large: the row the movies tool draws a film as.
	up(film, ({ film: name, ...d }) => framed(d, { type: "rows", form: "images", rows: [filmRow({ ...d, name })] })),
]);

/** An old kind's widget as a card@1, to send in its place (a stored
 *  session's, a stored moment's): its data upgraded with its `name` kept,
 *  its text as it was. Any other widget, or one whose data its kind
 *  doesn't read, as it is. */
export function upgradeWidget<W extends { kind: string; v: number; data?: unknown }>(w: W): W {
	const key = `${w.kind}@${w.v}`;
	const up = UPGRADE.get(key);
	const read = up && CARDS.get(key)!.schema.safeParse(w.data);
	if (!up || !read?.success) return w;
	const { name } = read.data as { name?: string };
	return { ...w, kind: "card", v: 1, data: { ...(name ? { name } : {}), ...up(read.data) } };
}
