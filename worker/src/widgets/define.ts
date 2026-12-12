// A widget kind is one module: a zod schema for its data, a plain-text
// fallback, and an ANSI renderer. Tools build widgets from data with
// `make`; the model never writes them, it reads their `text`. DOM renderers
// live on the web side, so this stays DOM-free and bundles in the Worker.
//
// THE RULES
// - `kind@v` names the shape. A change that an old client can't read is a
//   new `v`, never an edit to the schema in place.
// - `text(data)` is a plain line or a few: what SSH without the kind, a
//   screen reader, a client that doesn't know the kind, and a model see.
// - `ansi(data, ctx)` is pure and deterministic, and every line it returns
//   is at most `ctx.width` cells wide (see ansi.ts).

import type { z } from "zod";

/** What an ANSI surface can draw: its width in cells, its colours, whether
 *  it has box-drawing glyphs, and whether it opens OSC 8 links. */
export interface AnsiContext {
	width: number;
	color: "none" | "16" | "256" | "truecolor";
	unicode: boolean;
	osc8: boolean;
}

/** A widget as a capability builds it: the protocol's `kind@v`, its data,
 *  and the required plain-text fallback. */
export interface Widget {
	kind: string;
	v: number;
	data: unknown;
	text: string;
}

export interface WidgetKind<S extends z.ZodType = z.ZodType> {
	kind: string;
	v: number;
	schema: S;
	text(data: z.output<S>): string;
	ansi(data: z.output<S>, ctx: AnsiContext): string[];
}

export type DefinedWidget<S extends z.ZodType = z.ZodType> = WidgetKind<S> & {
	/** `kind@v`, the registry's key. */
	key: string;
	/** A widget of this kind with its text written. Its data is checked
	 *  where every event is, in `checkEvent`, so a bad shape becomes the
	 *  answer's error event rather than a throw inside the tool's run. */
	make(data: z.output<S>): Widget;
};

export function defineWidget<S extends z.ZodType>(w: WidgetKind<S>): DefinedWidget<S> {
	if (!/^[a-z][a-z0-9-]*$/.test(w.kind) || !Number.isInteger(w.v) || w.v < 1) throw new Error(`bad widget kind ${w.kind}@${w.v}`);
	return {
		...w,
		key: `${w.kind}@${w.v}`,
		make: (data) => ({ kind: w.kind, v: w.v, data, text: w.text(data) }),
	};
}
