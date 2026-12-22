// A card kind (a `widget` event on the wire) is one module: a zod schema for its data and a plain-text
// fallback. Tools build widgets from data with `make`; the model never
// writes them, it reads their `text`. DOM renderers
// live on the web side, so this stays DOM-free and bundles in the Worker.
//
// THE RULES
// - `kind@v` names the shape. A change that an old client can't read is a
//   new `v`, never an edit to the schema in place.
// - `text(data)` is a plain line or a few: what SSH without the kind, a
//   screen reader, a client that doesn't know the kind, and a model see.
// - `title` is the header ("AMC · next"); `name` is only a styling hook (the
//   source: `amc`). Figures are `value` plus `display`, days are `IsoDate`,
//   links `HttpsUrl`: build on the primitives in ./schema.ts.
//
// ADDING A KIND
// 1. ./<kind>.ts: its zod schema and `defineCard({ kind, v, schema, text })`.
// 2. A line in CARDS (./index.ts).
// 3. `full` and `minimal` payloads in FIXTURES (./fixtures.ts). The
//    conformance suite (./conformance.test.ts) holds the kind to them; its
//    first run writes the text snapshot (commit __snapshots__).
// The page draws card@1, theme@2 and topics@1 alone (DRAWN,
// src/chat/cards/index.ts) and shows any other kind's `text`. A new look is
// usually a new part (../parts) inside card@1; a kind of its own needs
// src/chat/cards/<kind>.ts with `renderer`, an entry in DRAWN, and its twin
// in the catalogue (src/pages/design-system.astro). An old kind the tools
// stop sending stays here, readable: an UPGRADE entry (../parts/upgrade.ts)
// turns a kept one into card@1 on the Worker.

import type * as z from "zod/mini";

/** A widget as a capability builds it: the protocol's `kind@v`, its data,
 *  and the required plain-text fallback. */
export interface Widget {
	kind: string;
	v: number;
	data: unknown;
	text: string;
}

interface CardKind<S extends z.ZodMiniType = z.ZodMiniType> {
	kind: string;
	v: number;
	schema: S;
	text(data: z.output<S>): string;
	/** How a client reads data its schema refuses, when it can read some of
	 *  it (card@1: the parts it can); null when it can't. */
	read?(data: unknown): z.output<S> | null;
}

export type DefinedCard<S extends z.ZodMiniType = z.ZodMiniType> = CardKind<S> & {
	/** `kind@v`, the registry's key. */
	key: string;
	/** A widget of this kind with its text written. Its data is checked
	 *  where every event is, in `checkEvent`, so a bad shape becomes the
	 *  answer's error event rather than a throw inside the tool's run; until
	 *  then it is as built, a default (a figure's `exact`) left out, though
	 *  its text is written with the default in. */
	make(data: z.input<S>): Widget;
};

// Pure (the annotation tells the bundler so): a kind nothing reads is
// left out of the page's scripts, its text with it (the package is
// "sideEffects": false for the same reason). tests/chat-bundle.spec.ts.
/* @__NO_SIDE_EFFECTS__ */
export function defineCard<S extends z.ZodMiniType>(w: CardKind<S>): DefinedCard<S> {
	if (!/^[a-z][a-z0-9-]*$/.test(w.kind) || !Number.isInteger(w.v) || w.v < 1) throw new Error(`bad widget kind ${w.kind}@${w.v}`);
	return {
		...w,
		key: `${w.kind}@${w.v}`,
		make: (data) => {
			// The text from the data as its schema reads it (its defaults filled in), else as built.
			const read = w.schema.safeParse(data);
			return { kind: w.kind, v: w.v, data, text: w.text((read.success ? read.data : data) as z.output<S>) };
		},
	};
}
