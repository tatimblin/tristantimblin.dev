// Every widget kind the core can emit, by `kind@v`. Adding a kind is a
// module in this folder and a line here; events.ts checks each widget event's
// data against this registry, and the page draws what it knows of it.

import { box } from "./box";
import type { DefinedWidget } from "./define";
import { film } from "./film";
import { list } from "./list";
import { quote, quoteLine } from "./quote";
import { stat } from "./stat";
import { tally } from "./tally";

export { box, film, list, quote, quoteLine, stat, tally };
export type { AnsiContext, DefinedWidget, Widget } from "./define";

export const WIDGETS: ReadonlyMap<string, DefinedWidget> = (() => {
	const m = new Map<string, DefinedWidget>();
	for (const w of [box, stat, list, quote, quoteLine, tally, film] as DefinedWidget[]) {
		if (m.has(w.key)) throw new Error(`duplicate widget ${w.key}`);
		m.set(w.key, w);
	}
	return m;
})();

/** The kind for `kind@v`, or undefined for one this core doesn't know. */
export const widgetKind = (kind: string, v: number) => WIDGETS.get(`${kind}@${v}`);
