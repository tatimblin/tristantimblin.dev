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
// 1. ./<kind>.ts: its zod schema and `defineCard({ kind, v, schema, text })`,
//    with `media: { field, ratio }` when its skeleton should show an image.
// 2. A line in CARDS (./index.ts), and its key in the registry test
//    (./cards.test.ts).
// 3. `full` and `minimal` payloads in FIXTURES (./fixtures.ts). The
//    conformance suite (./conformance.test.ts) holds the kind to them; its
//    first run writes the text snapshot (commit __snapshots__).
// No client work: the page draws a kind it has no styled card for as a
// skeleton. To style it later: src/chat/cards/<kind>.ts with `renderer`, an
// entry in STYLED (src/chat/cards/index.ts), and its twin in the catalogue
// (src/pages/design-system.astro).

import type { z } from "zod";

/** A widget as a capability builds it: the protocol's `kind@v`, its data,
 *  and the required plain-text fallback. */
export interface Widget {
	kind: string;
	v: number;
	data: unknown;
	text: string;
}

export interface CardKind<S extends z.ZodType = z.ZodType> {
	kind: string;
	v: number;
	schema: S;
	text(data: z.output<S>): string;
	/** Until the kind has a styled card, the image its skeleton draws on
	 *  top: the https URL in `field`, `ratio` its width over its height,
	 *  named by the text in `alt` (else the card's title). */
	media?: { field: keyof z.output<S> & string; ratio: number; alt?: keyof z.output<S> & string };
}

export type DefinedCard<S extends z.ZodType = z.ZodType> = CardKind<S> & {
	/** `kind@v`, the registry's key. */
	key: string;
	/** A widget of this kind with its text written. Its data is checked
	 *  where every event is, in `checkEvent`, so a bad shape becomes the
	 *  answer's error event rather than a throw inside the tool's run. */
	make(data: z.output<S>): Widget;
};

export function defineCard<S extends z.ZodType>(w: CardKind<S>): DefinedCard<S> {
	if (!/^[a-z][a-z0-9-]*$/.test(w.kind) || !Number.isInteger(w.v) || w.v < 1) throw new Error(`bad widget kind ${w.kind}@${w.v}`);
	return {
		...w,
		key: `${w.kind}@${w.v}`,
		make: (data) => ({ kind: w.kind, v: w.v, data, text: w.text(data) }),
	};
}
