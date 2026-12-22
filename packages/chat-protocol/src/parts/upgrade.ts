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

/** The frame's head: its title and styling hook. */
const head = (d: { name?: string; title: string }) => ({ ...(d.name ? { name: d.name } : {}), title: d.title });

/** A figure's stats from the old kinds' { label, display }. */
const statsOf = (s?: { label: string; display: string }[]) => (s?.length ? { stats: s.map((x) => ({ label: x.label, value: x.display })) } : {});

/** A figure from a headline and stats, or nothing with neither (a series without them). */
function heroOf(d: { headline?: { display: string; unit?: string }; stats?: { label: string; display: string }[] }): FigurePart[] {
	if (!d.headline && !d.stats?.length) return [];
	return [{ type: "figure", ...(d.headline ? { display: d.headline.display, ...(d.headline.unit ? { unit: d.headline.unit } : {}) } : {}), ...statsOf(d.stats) }];
}

export const UPGRADE: ReadonlyMap<string, Upgrade> = new Map([
	up(stat, (d) => ({
		...head(d),
		parts: [{ type: "figure", display: d.display, value: d.value, unit: d.unit, stats: d.items, href: d.href, note: d.caption }],
	})),
	up(tally, (d) => ({
		...head(d),
		parts: [
			{
				type: "figure",
				display: d.display,
				value: d.value,
				unit: unitFor(d),
				metric: metricAfter(d) || undefined,
				window: d.window,
				exact: d.exact,
				compare: d.compare,
				target: d.target,
				stats: d.items,
				href: d.href,
			},
		],
		caption: d.caption,
	})),
	up(list, (d) => ({
		...head(d),
		parts: [{ type: "rows", rows: d.items.map((i) => ({ title: i.label, value: i.value, detail: i.detail, href: i.href })) }],
		caption: d.caption,
	})),
	up(entries, (d) => ({
		...head(d),
		parts: [{ type: "rows", rows: d.rows.map(({ meta, ...r }) => ({ ...r, detail: meta })) }],
		caption: d.caption,
	})),
	up(wrapped, (d) => {
		const lines = [...wrappedLines(d), ...(d.caption ? [d.caption] : [])];
		return {
			...head(d),
			parts: [
				{ type: "figure", display: d.display, value: d.value, unit: d.unit, stats: d.items },
				...wrappedLists(d).map((l): Part => ({ type: "rows", label: l.label, rows: l.rows.map((r) => ({ title: r.label, value: r.value, detail: r.detail })) })),
			],
			...(lines.length ? { caption: lines } : {}),
		};
	}),
	up(series, (d) => ({ ...head(d), parts: [...heroOf(d), { type: "chart", series: d.series }], caption: d.caption })),
	up(calendar, ({ name, title, stats, caption, ...grid }) => ({
		...head({ name, title }),
		parts: [{ type: "grid", ...grid }, ...heroOf({ stats })],
		caption,
	})),
	up(body, ({ name, title, line, caption, ...rest }) => ({
		...head({ name, title }),
		parts: [{ type: "body", ...rest }, ...(line ? [{ type: "chart" as const, series: [{ label: title, points: line.points }], ends: lineEnds(line) }] : [])],
		caption,
	})),
	up(track, ({ name, title, ...rest }) => ({ ...head({ name, title }), parts: [{ type: "track", ...rest }] })),
]);
