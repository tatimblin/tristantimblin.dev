// Every card kind the core can emit, by `kind@v` (on the wire, a `widget`
// event). Adding a kind is a module in this folder, a line here and its
// fixtures (fixtures.ts);
// events.ts checks each widget event's data against this registry, and the
// page draws what it knows of it.

import { body } from "./body";
import { calendar } from "./calendar";
import type { DefinedCard } from "./define";
import { entries } from "./entries";
import { film } from "./film";
import { list } from "./list";
import { quote } from "./quote";
import { series } from "./series";
import { stat } from "./stat";
import { tally } from "./tally";
import { prompt } from "./prompt";
import { theme } from "./theme";
import { topics } from "./topics";
import { track } from "./track";
import { wrapped } from "./wrapped";
import { writing } from "./writing";

export { body, calendar, entries, film, list, prompt, quote, series, stat, tally, theme, topics, track, wrapped, writing };
export type { DefinedCard, Widget } from "./define";

export const CARDS: ReadonlyMap<string, DefinedCard> = (() => {
	const m = new Map<string, DefinedCard>();
	for (const w of [stat, list, quote, tally, film, theme, prompt, track, wrapped, series, body, calendar, writing, entries, topics] as DefinedCard[]) {
		if (m.has(w.key)) throw new Error(`duplicate widget ${w.key}`);
		m.set(w.key, w);
	}
	return m;
})();

/** The kind for `kind@v`, or undefined for one this core doesn't know. */
export const cardKind = (kind: string, v: number) => CARDS.get(`${kind}@${v}`);
