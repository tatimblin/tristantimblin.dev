// The old kinds as frames: each kind@v the page draws through parts, its
// data mapped to a frame of them. The page draws these kinds with nothing
// but this (src/chat/cards/index.ts); old events (a stored session, a
// moment) keep drawing after the tools stop sending them. film@1 is drawn
// as a skeleton, theme@2 and topics@1 stay their own kinds.
//
// A rows part is never empty on the wire, but an empty list@1 (or wrapped@1's
// empty lists) comes through here as `rows: []`, drawn "none".

import type * as z from "zod/mini";
import { body, calendar, entries, list, series, stat, tally, track, wrapped, type DefinedCard } from "../cards";
import { lineEnds } from "../cards/body";
import { unitFor, metricAfter } from "../cards/tally";
import { wrappedLines, wrappedLists } from "../cards/wrapped";
import type { Frame } from "./frame";
import type { FigurePart } from "./figure";
import type { Part } from "./index";

type Upgrade = (data: unknown) => Frame;
const up = <S extends z.ZodMiniType>(card: DefinedCard<S>, fn: (d: z.output<S>) => Frame): [string, Upgrade] => [card.key, fn as Upgrade];

/** A frame of `parts` under the kind's title, then its caption. */
const framed = (d: { name?: string; title: string; caption?: string | string[] }, ...parts: Part[]): Frame => ({ name: d.name, title: d.title, parts, caption: d.caption });

/** A figure from a headline and stats ({ label, display }), or none with neither. */
const heroOf = (d: { headline?: { display: string; unit?: string }; stats?: { label: string; display: string }[] }): FigurePart[] =>
	d.headline || d.stats?.length ? [{ type: "figure", ...d.headline, stats: d.stats?.map((s) => ({ label: s.label, value: s.display })) }] : [];

export const UPGRADE: ReadonlyMap<string, Upgrade> = new Map([
	up(stat, ({ caption, ...d }) => framed(d, { type: "figure", display: d.display, value: d.value, unit: d.unit, href: d.href, stats: d.items, note: caption })),
	up(tally, ({ name, title, caption, items, ...d }) => framed({ name, title, caption }, { type: "figure", ...d, unit: unitFor(d), metric: metricAfter(d) || undefined, stats: items })),
	up(list, (d) => framed(d, { type: "rows", rows: d.items.map(({ label, ...r }) => ({ title: label, ...r })) })),
	up(entries, (d) => framed(d, { type: "rows", rows: d.rows.map(({ meta, ...r }) => ({ ...r, detail: meta })) })),
	up(wrapped, (d) =>
		framed(
			{ ...d, caption: [...wrappedLines(d), ...(d.caption ? [d.caption] : [])] },
			{ type: "figure", display: d.display, value: d.value, unit: d.unit, stats: d.items },
			...wrappedLists(d).map((l): Part => ({ type: "rows", label: l.label, rows: l.rows.map(({ label, ...r }) => ({ title: label, ...r })) })),
		),
	),
	up(series, (d) => framed(d, ...heroOf(d), { type: "chart", series: d.series })),
	up(calendar, (d) => framed(d, { type: "grid", columns: d.columns, rows: d.rows, legend: d.legend }, ...heroOf(d))),
	up(body, ({ name, title, caption, line, ...d }) =>
		framed({ name, title, caption }, { type: "body", ...d }, ...(line ? [{ type: "chart" as const, series: [{ label: title, points: line.points }], ends: lineEnds(line) }] : [])),
	),
	up(track, ({ name, title, ...d }) => framed({ name, title }, { type: "track", ...d })),
]);
