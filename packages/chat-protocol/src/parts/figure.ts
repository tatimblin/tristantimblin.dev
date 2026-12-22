// A figure part: a headline (a number as said, or a song's title) with its
// unit, a few secondary figures, and the lines under them: the window the
// figure covers and a note. What stat@1 and tally@1 were, and the headline
// and stats over a chart, a grid or a body. `display` or `stats` is
// required: a calendar's figure is its stats alone. Its window line is
// tally@1's (windowWords, ../cards/tally.ts).

import * as z from "zod/mini";
import type { Widget } from "../cards/define";
import { HttpsUrl, PartMeta, StatFigure, Window } from "../cards/schema";
import { deltaWords, windowLine } from "../cards/tally";
import type { Frame } from "./frame";

const Line = z.string().check(z.minLength(1));

export const FigurePart = z
	.object({
		type: z.literal("figure"),
		...PartMeta,
		/** The headline as said: "552.3", "New Slang". */
		display: z.optional(Line),
		/** The headline as a number, when it is one. */
		value: z.optional(z.number()),
		/** Printed after the headline: "mi", "days trained". */
		unit: z.optional(Line),
		/** What's counted, when the unit doesn't say it: "commits" after "1,204 lines". */
		metric: z.optional(Line),
		/** The span the figure covers, and whether it is exactly it (tally@1's). */
		window: z.optional(Window),
		exact: z._default(z.boolean(), true),
		/** The same measure over a like-for-like period before; `delta` is value less compare's. */
		compare: z.optional(z.object({ label: Line, value: z.number().check(z.nonnegative()), display: Line, delta: z.number() })),
		/** A goal for the window. */
		target: z.optional(z.object({ label: Line, value: z.number().check(z.nonnegative()), display: Line })),
		/** A few secondary figures. */
		stats: z.optional(z.array(StatFigure).check(z.maxLength(4))),
		/** Where the headline links. */
		href: z.optional(HttpsUrl),
		/** A line under the figures: "12.3 mi in the last 7 days". */
		note: z.optional(Line),
	})
	.check(z.refine((p) => p.display !== undefined || !!p.stats?.length, "a figure has a headline or stats"));
/** As built; parsed, `exact` is filled in. */
export type FigurePart = z.input<typeof FigurePart>;

/** "552.3 mi", a figure as said with its unit. */
export const said = (h: { display: string; unit?: string }) => (h.unit ? `${h.display} ${h.unit}` : h.display);

/** "rides: 125, average: 12 mph". */
export const pairs = (xs: { label: string; value: string }[]) => xs.map((x) => `${x.label}: ${x.value}`).join(", ");

/** The part's words: "552.3 mi (12.3 mi in the last 7 days). rides: 125" (stat@1's and tally@1's rule). */
export function figureText(p: Omit<FigurePart, "type">): string {
	let head = p.display ? said({ display: p.display, unit: p.unit }) : "";
	if (p.metric) head += ` (${p.metric})`;
	if (p.window) head += ` (${windowLine({ window: p.window, exact: p.exact ?? true })})`;
	if (p.note) head += ` (${p.note})`;
	return [
		head,
		p.target && `${p.target.label}: ${p.target.display}`,
		p.compare && `${p.compare.label}: ${p.compare.display} (${deltaWords(p.compare.delta)})`,
		p.stats?.length && pairs(p.stats),
	]
		.filter(Boolean)
		.join(". ");
}

/** A card of one figure and no caption (a release's) with its note now
 *  `note` ("released 2 hours ago"), its text said again as its frame's
 *  (../parts/text.ts). The Worker sends a release as of then, the page
 *  draws it as of now: neither needs the frame's text for every part. */
export function noted<W extends Pick<Widget, "text"> & { data?: unknown }>(w: W, note: string): W {
	const f = w.data as Frame;
	if (f.parts[0]?.type !== "figure") return w;
	const p = { ...f.parts[0], note };
	return { ...w, data: { ...f, parts: [p] }, text: `${f.title}: ${figureText(p)}` };
}
